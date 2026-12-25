// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The air over the land — #4643: `far-air.ts`, under every weather a ride is
 * drawn in.
 */

import { describe, expect, it } from 'vitest';

import {
  FAR_AIR_FROM_METRES,
  FAR_AIR_GLSL,
  FAR_AIR_MOST_METRES,
  farAirEase,
  farAirMetres,
  farAirShare,
} from './far-air';
import { glslFunction } from './glsl-testing';
import { weathersRidden } from './testing/weathers';
import { fogFactor } from './world';

const weathers = weathersRidden();
const clearest = Math.min(...weathers.map(({ density }) => density));

describe('the air over the land — #4643', () => {
  it('is the world’s own fog up to where it eases off, and leaves it with no line drawn', () => {
    for (const { name, density } of weathers) {
      for (const depth of [0, 20, 80, FAR_AIR_FROM_METRES]) {
        expect(farAirShare(density, depth), name).toBeCloseTo(fogFactor(density, depth), 12);
      }
      const ease = farAirEase(density);
      const slope = (from: number): number =>
        farAirMetres(from + 0.01, ease) - farAirMetres(from, ease);
      expect(slope(FAR_AIR_FROM_METRES) / slope(FAR_AIR_FROM_METRES - 1), name).toBeCloseTo(1, 2);
    }
  });

  it('always grows with distance, so nothing further off is clearer than what is nearer', () => {
    for (const { name, density } of weathers) {
      let before = -1;
      for (let depth = 0; depth <= 2_000; depth += 5) {
        const share = farAirShare(density, depth);
        expect(share, `${name} at ${String(depth)}`).toBeGreaterThan(before);
        before = share;
      }
    }
  });

  it('leaves a town a kilometre off half its colour on a clear day, and next to none in a round’s rain', () => {
    expect(farAirMetres(1e9, farAirEase(clearest))).toBeCloseTo(FAR_AIR_MOST_METRES, 3);
    expect(farAirShare(clearest, 1_000)).toBeLessThan(0.56);
    const thickest = Math.max(...weathers.map(({ density }) => density));
    expect(farAirShare(thickest, 1_000)).toBeGreaterThan(0.9);
  });

  it('is thicker in thicker air, at every distance', () => {
    const ordered = weathers.map(({ density }) => density).sort((a, b) => a - b);
    for (const depth of [100, 300, 420, 1_000]) {
      const shares = ordered.map((density) => farAirShare(density, depth));
      expect(shares).toEqual([...shares].sort((a, b) => a - b));
    }
  });

  it('is worked out on the GPU by the same arithmetic', () => {
    const shader = glslFunction(FAR_AIR_GLSL, 'oylFogEased');
    for (const { density } of weathers) {
      const ease = farAirEase(density);
      for (let depth = 0; depth <= 2_000; depth += 50) {
        expect(shader(depth, ease)).toBeCloseTo(farAirMetres(depth, ease), 9);
      }
    }
  });
});
