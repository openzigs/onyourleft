// SPDX-License-Identifier: AGPL-3.0-or-later

/** #4876: the lamp's foot turned, off the committed model the furniture is built from. */

import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { LAMP_FOOT_RINGS, LAMP_SHAFT_TOP_METRES, lampWithTurnedFoot } from './lamp-foot';
import { REALISTIC_ROADSIDE_MODELS } from './realistic-assets';
import { roadsideFacts } from './realistic-bytes-testing';

const SHIPPED = fileURLToPath(new URL('../../public/realistic/', import.meta.url));
const FILE = roadsideFacts(join(SHIPPED, REALISTIC_ROADSIDE_MODELS.lamp));
const LAMP = lampWithTurnedFoot(FILE);

type Corner = readonly [x: number, y: number, z: number];

/** Each triangle of `model` as its corners and their normals. */
function trianglesOf(model: { readonly position: Float32Array; readonly normal: Float32Array }) {
  const read = (from: Float32Array, at: number): Corner => [
    from[at] as number,
    from[at + 1] as number,
    from[at + 2] as number,
  ];
  return Array.from({ length: model.position.length / 9 }, (_, triangle) => ({
    corners: [0, 3, 6].map((k) => read(model.position, triangle * 9 + k)),
    normals: [0, 3, 6].map((k) => read(model.normal, triangle * 9 + k)),
  }));
}

const foot = trianglesOf(LAMP).filter(({ corners }) =>
  corners.every(([, y]) => y < LAMP_SHAFT_TOP_METRES),
);

/** How far out of round the rings of `triangles` under a metre are: the widest corner over the narrowest, at its worst. */
function outOfRound(triangles: ReturnType<typeof trianglesOf>): number {
  const rings = new Map<number, number[]>();
  for (const [x, y, z] of triangles.flatMap(({ corners }) => corners)) {
    if (y > 0.8) continue;
    const ring = Math.round(y * 10);
    rings.set(ring, [...(rings.get(ring) ?? []), Math.hypot(x, z)]);
  }
  return Math.max(...[...rings.values()].map((radii) => Math.max(...radii) / Math.min(...radii)));
}

describe('the lamp’s foot, turned — #4876', () => {
  it('is the file’s own lamp above its shaft, and as many triangles as the file', () => {
    expect(LAMP.triangles).toBe(FILE.triangles);
    expect(LAMP.position).toHaveLength(FILE.triangles * 9);
    expect(LAMP.normal).toHaveLength(LAMP.position.length);
    expect(LAMP.colour).toHaveLength(LAMP.position.length);
    const above = (model: typeof FILE | typeof LAMP): string[] =>
      trianglesOf(model)
        .filter(({ corners }) => corners.some(([, y]) => y >= LAMP_SHAFT_TOP_METRES))
        .map((triangle) => JSON.stringify(triangle));
    expect(above(LAMP).length).toBeGreaterThan(150);
    expect(above(LAMP)).toEqual(above(FILE));
  });

  it('stands on the ground, round about the lamp’s own axis, and up to the collar', () => {
    expect(foot.length).toBe(52);
    const ys = foot.flatMap(({ corners }) => corners.map(([, y]) => y));
    expect(Math.min(...ys)).toBe(0);
    expect(Math.max(...ys)).toBeGreaterThan(LAMP_SHAFT_TOP_METRES - 0.05);
    expect(outOfRound(foot)).toBeLessThan(1.001);
    // As wide at the ground as the scan is, to a centimetre.
    const widest = (model: typeof FILE | typeof LAMP): number =>
      Math.max(
        ...trianglesOf(model)
          .flatMap(({ corners }) => corners)
          .filter(([, y]) => y < 0.05)
          .map(([x, , z]) => Math.hypot(x, z)),
      );
    expect(Math.abs(widest(LAMP) - widest(FILE))).toBeLessThan(0.01);
    expect(widest(LAMP)).toBeCloseTo((LAMP_FOOT_RINGS[0] as readonly [number, number])[1], 6);
  });

  it('faces out, each face and each corner’s light', () => {
    for (const { corners, normals } of foot) {
      const [a, b, c] = corners as [Corner, Corner, Corner];
      const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]] as const;
      const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]] as const;
      const face = [
        u[1] * v[2] - u[2] * v[1],
        u[2] * v[0] - u[0] * v[2],
        u[0] * v[1] - u[1] * v[0],
      ] as const;
      const out = [a[0] + b[0] + c[0], a[2] + b[2] + c[2]] as const;
      expect(face[0] * out[0] + face[2] * out[1]).toBeGreaterThan(0);
      for (const normal of normals) {
        expect(Math.hypot(...normal)).toBeCloseTo(1, 5);
        expect(normal[0] * face[0] + normal[1] * face[1] + normal[2] * face[2]).toBeGreaterThan(0);
      }
    }
  });

  it('is the colour of the iron it replaces', () => {
    const colours = [...LAMP.colour.slice(-52 * 9)];
    for (const channel of colours) {
      expect(channel).toBeGreaterThan(0.02);
      expect(channel).toBeLessThan(0.06);
    }
  });

  it('leaves alone a model with nothing down there', () => {
    const high = {
      position: Float32Array.of(0, 3, 0, 1, 3, 0, 0, 4, 0),
      normal: new Float32Array(9),
      colour: new Float32Array(9),
      triangles: 1,
    };
    expect(lampWithTurnedFoot(high)).toBe(high);
  });
});
