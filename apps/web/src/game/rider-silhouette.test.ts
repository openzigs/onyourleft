// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The arithmetic of the realistic riders' bike-shaped shadow — #626. The real
 * rider's silhouette is measured in `realistic-textures.test.ts`, where the
 * committed body loads; these hold the pieces to shapes whose answer is known.
 */

import { describe, expect, it } from 'vitest';

import { WHEEL_HAZE_RADIUS_METRES, wheelHaze } from './aero-bike';
import { GlslProgram } from './glsl-program-testing';
import type { RiderMarker } from './port';
import { WHEEL_RADIUS } from './bicycle';
import { emptyRiderFadeLine, riderFadeLine } from './rider-fade';
import { isConstructedMaterial, RiderSilhouetteBelt, STYLISED_RIDER_SLOTS } from './three-renderer';
import type { SunStyle } from './world';
import { REALISTIC_REMOTE_RIDERS, REALISTIC_RIDER_SILHOUETTE_BYTES } from './realistic-budget';
import {
  rasteriseSilhouette,
  DAY_RIM,
  DUSK_RIM,
  silhouetteCoverage,
  silhouetteFootprint,
  silhouetteThrow,
  softenedSilhouette,
  SILHOUETTE_SOFTEN_PER_METRE,
  SILHOUETTE_ALONG_TEXELS,
  SILHOUETTE_COVERED,
  SILHOUETTE_MARGIN_METRES,
  SILHOUETTE_TEXTURE_BYTES,
  SILHOUETTE_UP_TEXELS,
  type RiderSilhouette,
} from './rider-silhouette';

/** three's `DoubleSide`: only `three-renderer.ts` may import it (`three-seam.test.ts`). */
const DOUBLE_SIDE = 2;

/** A flat, thin panel across nothing: `z` from `z0` to `z1`, `y` from 0 to `top`, at `x`. */
function panel(z0: number, z1: number, top: number, x = 0): number[] {
  return [x, 0, z0, x, 0, z1, x, top, z1, x, 0, z0, x, top, z1, x, top, z0];
}

/** A rider facing north (+Z) with the sun somewhere. */
function facingNorth(kind: RiderMarker['kind'] = 'rider', lean = 0): RiderMarker {
  return {
    kind,
    x: 0,
    y: 0,
    z: 0,
    headingX: 0,
    headingZ: 1,
    lean,
    bodyLean: 0,
    pedalling: 0,
    rideSeconds: 0,
  };
}

describe('rasteriseSilhouette — #626', () => {
  it('fills what a triangle covers from the side, and keeps how far across it reaches', () => {
    // A post from z −0.5 to 0.5 and 1 m tall, 0.2 m across; a thin panel
    // beside it spans the picture's full length so the bounds are known.
    const silhouette = rasteriseSilhouette(
      new Float32Array([...panel(-1, 1, 0.1, 0.05), ...panel(-0.05, 0.05, 1, 0.2)]),
    );
    expect(silhouette.bounds.zMin).toBe(-1);
    expect(silhouette.bounds.zMax).toBe(1);
    expect(silhouette.bounds.height).toBeCloseTo(1, 6);
    expect(silhouette.bounds.reach).toBeCloseTo(0.2, 6);
    expect(silhouette.texels).toHaveLength(SILHOUETTE_ALONG_TEXELS * SILHOUETTE_UP_TEXELS * 2);
    const texel = (z: number, y: number): readonly [number, number] => {
      const column = Math.floor(((z + 1) / 2) * SILHOUETTE_ALONG_TEXELS);
      const row = Math.floor(y * SILHOUETTE_UP_TEXELS);
      const at = (row * SILHOUETTE_ALONG_TEXELS + column) * 2;
      return [silhouette.texels[at] as number, silhouette.texels[at + 1] as number];
    };
    // The post, and its reach: the whole of the picture's.
    expect(texel(0, 0.5)).toEqual([255, 255]);
    // The low panel, reaching a quarter of it.
    expect(texel(-0.8, 0.05)).toEqual([255, Math.round(0.25 * 255)]);
    // Where the two overlap, the further reach.
    expect(texel(0, 0.05)).toEqual([255, 255]);
    // Beside the post above the panel: nothing.
    expect(texel(0.5, 0.5)).toEqual([0, 0]);
  });

  it('refuses what is not whole triangles', () => {
    expect(() => rasteriseSilhouette(new Float32Array(0))).toThrow(/whole triangles/);
    expect(() => rasteriseSilhouette(new Float32Array(8))).toThrow(/whole triangles/);
  });

  it('is one texture inside #626’s 128 KiB', () => {
    expect(SILHOUETTE_TEXTURE_BYTES).toBe(64 * 1024);
    // #4877: the day's and dusk's.
    expect(2 * SILHOUETTE_TEXTURE_BYTES).toBeLessThanOrEqual(REALISTIC_RIDER_SILHOUETTE_BYTES);
    expect(REALISTIC_RIDER_SILHOUETTE_BYTES).toBe(128 * 1024);
  });
});

describe('silhouetteThrow — #626', () => {
  it('throws along the bicycle with the sun behind it, and across with the sun abeam', () => {
    const thrown = { x: 0, z: 0 };
    // A sun due south, 45° up: a shadow one metre per metre, due north —
    // straight ahead of a rider facing north.
    expect(
      silhouetteThrow(facingNorth(), { x: 0, y: Math.SQRT1_2, z: -Math.SQRT1_2 }, thrown),
    ).toBe(true);
    expect(thrown.x).toBeCloseTo(0, 12);
    expect(thrown.z).toBeCloseTo(1, 12);
    // A sun in the east (world −X since #583), 45° up: thrown west, to +X,
    // which is the bicycle's own +X — its left — for a rider facing north.
    expect(
      silhouetteThrow(facingNorth(), { x: -Math.SQRT1_2, y: Math.SQRT1_2, z: 0 }, thrown),
    ).toBe(true);
    expect(thrown.x).toBeCloseTo(1, 12);
    expect(thrown.z).toBeCloseTo(0, 12);
  });

  it('leans with the rider: a leaning rider under a sun overhead casts toward the inside of the bend', () => {
    const thrown = { x: 0, z: 0 };
    // A lean of +φ takes the top toward −X, so the shadow of a point `y` up
    // lands `y·sin φ` toward −X.
    expect(silhouetteThrow(facingNorth('rider', 0.3), { x: 0, y: 1, z: 0 }, thrown)).toBe(true);
    expect(thrown.x).toBeLessThan(-0.25);
    expect(thrown.z).toBeCloseTo(0, 12);
  });

  it('casts nothing for the ghost, or under a sun on the horizon', () => {
    const thrown = { x: 3, z: 3 };
    expect(silhouetteThrow(facingNorth('ghost'), { x: 0, y: 1, z: 0 }, thrown)).toBe(false);
    expect(silhouetteThrow(facingNorth(), { x: 0, y: 0, z: -1 }, thrown)).toBe(false);
    expect(thrown).toEqual({ x: 3, z: 3 });
    // The pacer casts one.
    expect(silhouetteThrow(facingNorth('bot'), { x: 0, y: 1, z: 0 }, thrown)).toBe(true);
  });
});

describe('softenedSilhouette — #4644', () => {
  // A post 1.6 m tall and 4 cm along the bicycle, on a base that sets the length.
  const positions = new Float32Array([
    ...panel(-1, 1, 0.02, 0.05),
    ...panel(-0.02, 0.02, 1.6, 0.05),
  ]);
  const crisp = rasteriseSilhouette(positions, 1.6 * SILHOUETTE_SOFTEN_PER_METRE);
  const soft = softenedSilhouette(positions);
  /** A row's covers along the bicycle, `y` up, 0 to 1. */
  const row = (of: RiderSilhouette, y: number): number[] => {
    const at = Math.floor((y / of.bounds.height) * SILHOUETTE_UP_TEXELS);
    return Array.from(
      { length: SILHOUETTE_ALONG_TEXELS },
      (_, z) => (of.texels[(at * SILHOUETTE_ALONG_TEXELS + z) * 2] ?? 0) / 255,
    );
  };
  const wide = (covers: readonly number[]): number => covers.filter((each) => each > 0).length;

  it('spreads each row by its height, so a shadow is sharp at the tyre and soft at the head', () => {
    const widths = [0.15, 0.7, 1.4].map((y) => wide(row(soft, y)));
    const [low = 0, middle = 0, high = 0] = widths;
    expect(low).toBeLessThan(wide(row(crisp, 0.15)) + 6);
    expect(middle).toBeGreaterThan(low * 1.5);
    expect(high).toBeGreaterThan(middle * 1.5);
  });

  it('spreads the shadow and does not add to it, inside the room it makes', () => {
    const sum = (covers: readonly number[]): number => covers.reduce((all, each) => all + each, 0);
    for (const y of [0.7, 1.1]) {
      expect(sum(row(soft, y)) / sum(row(crisp, y))).toBeCloseTo(1, 1);
      expect(Math.max(...row(soft, y))).toBeLessThan(1);
    }
    expect(soft.bounds.zMin).toBeCloseTo(crisp.bounds.zMin, 6);
    expect(soft.bounds.height).toBeCloseTo(1.6 * (1 + SILHOUETTE_SOFTEN_PER_METRE), 5);
    // Nothing reaches the picture's own edge, where it would be cut off square.
    const top = Array.from({ length: SILHOUETTE_ALONG_TEXELS }, (_, z) => z).map(
      (z) => soft.texels[((SILHOUETTE_UP_TEXELS - 1) * SILHOUETTE_ALONG_TEXELS + z) * 2] ?? 0,
    );
    expect(Math.max(...top)).toBeLessThan(8);
  });
});

/** A rider's own shape: a wheel at the road, and shoulders wider than it over it. */
const SHOULDERED = new Float32Array([
  ...panel(-0.9, 0.9, 0.8, 0.03),
  ...panel(-0.2, 0.2, 0.7, 0.25).map((each, at) => (at % 3 === 1 ? each + 0.8 : each)),
]);

describe('dusk’s rim — #4877', () => {
  // A trunk and three limbs as thin as an arm, about a rider's height, with the
  // sun abeam of them and 8° up: the limbs are what a soft edge thins away.
  const limb = (z: number): number[] => panel(z, z + 0.05, 1.5, 0.03);
  const side = new Float32Array([
    ...panel(-0.9, 0.9, 0.03, 0.05),
    ...panel(-0.2, 0.2, 1.6, 0.15),
    ...[-0.5, 0.4, 0.6].flatMap(limb),
  ]);
  const thrown = { x: 1 / Math.tan((8 * Math.PI) / 180), z: 0 };
  /** The square metres of road covered more than `least`. */
  const covered = (of: RiderSilhouette, least: number): number => {
    const step = 0.03;
    let points = 0;
    for (let across = -1; across < 13; across += step) {
      for (let along = -1.2; along < 1.2; along += step) {
        if (silhouetteCoverage(of, thrown, across, along) > least) points += 1;
      }
    }
    return points * step * step;
  };
  const crisp = rasteriseSilhouette(side);
  const dusk = softenedSilhouette(side, DUSK_RIM);

  it('leaves the solid part of a long shadow as large as the shape casts it, where the day’s does not', () => {
    const solid = covered(crisp, 0.9);
    expect(solid).toBeGreaterThan(3);
    expect(covered(dusk, 0.9) / solid).toBeGreaterThan(0.95);
    expect(covered(dusk, 0.9) / solid).toBeLessThan(1.05);
    // THE CONTROL: the day's own softness, cast by the same sun.
    expect(covered(softenedSilhouette(side, DAY_RIM), 0.9) / solid).toBeLessThan(0.7);
  });

  it('is read over fewer heights than its whole reach, and none that is covered is left out', () => {
    const wide = softenedSilhouette(SHOULDERED, DUSK_RIM);
    const { height, reach } = wide.bounds;
    const loose = { ...wide, taper: { from: reach, grows: 0 } };
    let closest = Infinity;
    for (let index = 0; index < SILHOUETTE_ALONG_TEXELS * SILHOUETTE_UP_TEXELS; index += 1) {
      const y =
        ((Math.floor(index / SILHOUETTE_ALONG_TEXELS) + 0.5) / SILHOUETTE_UP_TEXELS) * height;
      const across = ((wide.texels[index * 2 + 1] as number) / 255) * reach;
      closest = Math.min(closest, wide.taper.from + y * wide.taper.grows - across);
    }
    // Every row is inside it, and one is all but on it.
    expect(closest).toBeGreaterThanOrEqual(0);
    expect(closest).toBeLessThan(0.01);
    expect(wide.taper.from).toBeLessThan(0.6 * reach);
    // And the shadow is the one the whole reach casts.
    expect(covered(wide, 0.5) / covered(loose, 0.5)).toBeGreaterThan(0.99);
    // By day the whole reach is read, as it was.
    const day = softenedSilhouette(side, DAY_RIM);
    expect(day.taper).toEqual({ from: day.bounds.reach, grows: 0 });
  });

  it('is firm by the wheels and softer the further the shadow is thrown', () => {
    /** How much road along the bicycle the edge of the trunk's shadow takes, `y` up it. */
    const rim = (y: number): number => {
      let points = 0;
      for (let along = 0; along < 0.6; along += 0.002) {
        const cover = silhouetteCoverage(dusk, thrown, y * thrown.x, along, 200);
        if (cover > 0.05 && cover < 0.95) points += 1;
      }
      return points * 0.002;
    };
    expect(rim(0.2)).toBeLessThan(0.02);
    expect(rim(1.4)).toBeGreaterThan(rim(0.2) + 0.015);
  });
});

describe('a wheel’s shadow is a disc and not a hoop — #5026', () => {
  const side = new Float32Array(panel(-0.02, 0.02, 1.6, 0.2));
  const hub = 0.5;
  // Long enough behind and ahead for the wheel to be in the picture.
  const body = new Float32Array([...side, ...panel(-1, -0.98, 0.1), ...panel(0.98, 1, 0.1)]);
  /** What a sun 45° up on the bicycle's side casts of the wheel `up` and `along` from its hub. */
  const castAt = (of: RiderSilhouette, along: number, up: number): number =>
    silhouetteCoverage(of, { x: 1, z: 0 }, WHEEL_RADIUS + up, hub + along, 200);

  it.each([
    ['the day’s', DAY_RIM],
    ['dusk’s', DUSK_RIM],
  ] as const)('covered inside as its spokes cover it, in %s picture', (_, rim) => {
    const hoop = softenedSilhouette(body, rim);
    const disc = softenedSilhouette(body, rim, [hub]);
    for (const [along, up] of [
      [0.1, 0],
      [0, 0.15],
      [-0.12, -0.12],
    ] as const) {
      expect(castAt(hoop, along, up)).toBe(0);
      const haze = wheelHaze(Math.hypot(along, up));
      expect(castAt(disc, along, up)).toBeGreaterThan(0.6 * haze);
      expect(castAt(disc, along, up)).toBeLessThan(2 * rim.outside * 1.3 * haze);
    }
    // Nothing past the rim's bore but what the softening spreads, nor at a
    // place no hub was given, and what was covered already is as it was.
    expect(castAt(disc, 0, WHEEL_HAZE_RADIUS_METRES + 0.1)).toBeLessThan(0.01);
    expect(silhouetteCoverage(disc, { x: 1, z: 0 }, WHEEL_RADIUS, -hub, 200)).toBe(0);
    expect(silhouetteCoverage(disc, { x: 1, z: 0 }, 0.8, 0, 200)).toBe(
      silhouetteCoverage(hoop, { x: 1, z: 0 }, 0.8, 0, 200),
    );
    expect(disc.bounds).toEqual(hoop.bounds);
  });
});

describe('silhouetteCoverage — the shader’s arithmetic — #626', () => {
  // A thin post 1 m tall at z = 0, 2 cm across, and two specks a metre either
  // side that set the bounds; seen from the side.
  const post: RiderSilhouette = rasteriseSilhouette(
    new Float32Array([
      ...panel(-1, -0.98, 0.02, 0.01),
      ...panel(0.98, 1, 0.02, 0.01),
      ...panel(-0.02, 0.02, 1, 0.01),
    ]),
  );

  it('casts a post along the throw: its shadow runs from its foot to its top’s shadow', () => {
    const thrown = { x: 0, z: 0.5 };
    expect(silhouetteCoverage(post, thrown, 0, 0.25)).toBeGreaterThan(0.5);
    expect(silhouetteCoverage(post, thrown, 0, 0.45)).toBeGreaterThan(0.5);
    // Past the top's shadow, and behind the foot: nothing.
    expect(silhouetteCoverage(post, thrown, 0, 0.6)).toBe(0);
    expect(silhouetteCoverage(post, thrown, 0, -0.2)).toBe(0);
    // Beside it: nothing.
    expect(silhouetteCoverage(post, thrown, 0.2, 0.25)).toBe(0);
  });

  it('casts it across when the sun is abeam, and covers nothing a metre off', () => {
    const thrown = { x: 0.5, z: 0 };
    // #4644: 0.4, and 0.5 until its edge was softened: half a metre up, a post
    // 2 cm across is thinner than its shadow's own rim.
    expect(silhouetteCoverage(post, thrown, 0.25, 0)).toBeGreaterThan(0.4);
    expect(silhouetteCoverage(post, thrown, -0.25, 0)).toBe(0);
    expect(silhouetteCoverage(post, thrown, 0.25, 1)).toBe(0);
  });

  it.each([
    ['as it was rasterised', post.rim],
    ['with the day’s rim', DAY_RIM],
    ['with dusk’s', DUSK_RIM],
  ])('never covers a point outside the footprint the quad is drawn over, %s', (_, rim) => {
    const soft = { ...post, rim };
    for (const thrown of [
      { x: 0.7, z: 0 },
      { x: 0, z: -0.7 },
      { x: -0.3, z: 0.4 },
    ]) {
      const area = silhouetteFootprint(soft, thrown, {
        acrossMin: 0,
        acrossMax: 0,
        alongMin: 0,
        alongMax: 0,
      });
      let inside = 0;
      for (let a = -3; a <= 3; a += 0.05) {
        for (let c = -3; c <= 3; c += 0.05) {
          const covered = silhouetteCoverage(soft, thrown, a, c) > 0;
          const within =
            a >= area.acrossMin && a <= area.acrossMax && c >= area.alongMin && c <= area.alongMax;
          if (covered) {
            expect(within, `${String(a)}, ${String(c)}`).toBe(true);
            inside += 1;
          }
        }
      }
      expect(inside).toBeGreaterThan(5);
    }
  });
});

describe('the silhouette belt — one instanced transparent draw — #626', () => {
  const side = new Float32Array(panel(-0.8, 0.8, 1.5, 0.2));
  const silhouette = rasteriseSilhouette(side);
  const dusk = softenedSilhouette(side, DUSK_RIM);
  const sun: SunStyle = { x: 0.3, y: 0.8, z: -0.4, ambient: 0.4, direct: 0.75 };
  const at = (kind: RiderMarker['kind'], z: number): RiderMarker => ({
    ...facingNorth(kind),
    z,
    y: 3,
  });

  it('draws one silhouette per rider who casts one, none for the ghost, each with its own throw', () => {
    const belt = new RiderSilhouetteBelt({ day: silhouette, dusk });
    belt.setShown(true);
    belt.place([at('rider', 0), at('ghost', -20), at('bot', 50)], sun);
    expect(belt.mesh.count).toBe(2);
    expect(belt.mesh.visible).toBe(true);
    const throws = belt.mesh.geometry.getAttribute('oylThrow');
    for (const [slot, each] of [at('rider', 0), at('bot', 50)].entries()) {
      const thrown = { x: 0, z: 0 };
      silhouetteThrow(each, sun, thrown);
      expect(throws.getX(slot)).toBeCloseTo(thrown.x, 5);
      expect(throws.getY(slot)).toBeCloseTo(thrown.z, 5);
      // Placed on the rider, lifted as the blob is.
      const matrix = belt.mesh.instanceMatrix.array;
      expect(matrix[slot * 16 + 13]).toBeCloseTo(3.02, 5);
      expect(matrix[slot * 16 + 14]).toBeCloseTo(each.z, 5);
    }
    expect(belt.mesh.instanceMatrix.version).toBeGreaterThan(0);
    expect((throws as unknown as { version: number }).version).toBeGreaterThan(0);
  });

  it('#2596 — casts none for a rider faded out, and a lighter one as it is part faded', () => {
    const belt = new RiderSilhouetteBelt({ day: silhouette, dusk });
    belt.setShown(true);
    const rider = at('rider', 0);
    const line = riderFadeLine(
      { ...rider, y: 3, targetAheadMetres: 25, eyeRoadY: 3, targetRoadY: 3 },
      [rider],
      emptyRiderFadeLine(),
    );
    // A quarter metre off the camera's line: half way out of the rider's lane.
    const part = { ...at('bot', -2.05), x: 0.25 };
    belt.place([rider, at('bot', -2.05), part], sun, line);
    expect(belt.mesh.count).toBe(2);
    const throws = belt.mesh.geometry.getAttribute('oylThrow');
    expect(throws.getZ(0)).toBe(0);
    expect(throws.getZ(1)).toBeCloseTo(0.5, 6);
    expect(belt.mesh.instanceMatrix.array[16 + 12]).toBeCloseTo(0.25, 5);
    // The shader takes that share off the darkness.
    const material = belt.mesh.material as unknown as { fragmentShader: string };
    expect(material.fragmentShader).toMatch(
      /gl_FragColor = vec4\(.*sunTaken.*skyTaken.* \* \(1\.0 - vOylFaded\)\);/,
    );
    // With no line, the control, both bots cast whole.
    belt.place([rider, at('bot', -2.05), part], sun);
    expect(belt.mesh.count).toBe(3);
    expect(throws.getZ(1)).toBe(0);
  });

  it('is as dark as the light has it, whatever a gate asked once it lets go — PR #3409, #4644', () => {
    const belt = new RiderSilhouetteBelt({ day: silhouette, dusk });
    const material = belt.mesh.material as unknown as {
      uniforms: {
        oylDarkness: { value: number };
        oylOccluded: { value: { x: number; y: number } };
      };
    };
    const uniforms = material.uniforms;
    belt.setDarkening({ sun: 0.4, occludedOpen: 0.1, occludedShade: 0.6 });
    expect(uniforms.oylDarkness.value).toBe(0.4);
    expect(belt.darkness()).toBe(0.4);
    expect(uniforms.oylOccluded.value.x).toBe(0.1);
    expect(uniforms.oylOccluded.value.y).toBe(0.6);
    // The gate's own darkness is kept over the light's until it lets go.
    belt.setDarkness(1);
    belt.setDarkening({ sun: 0.2, occludedOpen: 0.1, occludedShade: 0.6 });
    expect(uniforms.oylDarkness.value).toBe(1);
    belt.setDarkness(undefined);
    belt.setDarkening({ sun: 0.2, occludedOpen: 0.1, occludedShade: 0.6 });
    expect(uniforms.oylDarkness.value).toBe(0.2);
  });

  it('casts dusk’s picture at dusk and the day’s again after it, all of it and in one draw — #4877', () => {
    const belt = new RiderSilhouetteBelt({ day: silhouette, dusk });
    const { uniforms } = belt.mesh.material as unknown as {
      uniforms: {
        oylSilhouette: { value: { image: { data: Uint8Array } } };
        oylBounds: { value: { toArray(): number[] } };
        oylRim: { value: { toArray(): number[] } };
        oylReads: { value: { toArray(): number[] } };
        oylTaper: { value: { toArray(): number[] } };
      };
    };
    const casts = (of: RiderSilhouette): void => {
      const { zMin, zMax, height, reach } = of.bounds;
      expect(belt.silhouette).toBe(of);
      expect(uniforms.oylSilhouette.value.image.data).toBe(of.texels);
      expect(uniforms.oylBounds.value.toArray()).toEqual([zMin, zMax, height, reach]);
      const { perMetre, outside, most, perShadowMetre, foot } = of.rim;
      expect(uniforms.oylRim.value.toArray()).toEqual([perMetre, outside]);
      expect(uniforms.oylReads.value.toArray()).toEqual([most, perShadowMetre, foot]);
      expect(uniforms.oylTaper.value.toArray()).toEqual([of.taper.from, of.taper.grows]);
    };
    // Not vacuous: the two are different pictures of different sizes.
    expect(dusk.bounds.height).not.toBe(silhouette.bounds.height);
    casts(silhouette);
    belt.setDusk(true);
    casts(dusk);
    belt.setDusk(false);
    casts(silhouette);
  });

  it('casts either picture as the TypeScript twin does, over a quad that holds it all — #4877', () => {
    const belt = new RiderSilhouetteBelt({
      day: softenedSilhouette(SHOULDERED, DAY_RIM),
      dusk: softenedSilhouette(SHOULDERED, DUSK_RIM),
    });
    const { vertexShader, fragmentShader } = belt.mesh.material as unknown as {
      vertexShader: string;
      fragmentShader: string;
    };
    // The quad as it is drawn: its corners, and its two triangles.
    const quad = belt.mesh.geometry;
    const corners = Array.from({ length: quad.getAttribute('position').count }, (_, at) => [
      quad.getAttribute('position').getX(at),
      0,
      quad.getAttribute('position').getZ(at),
    ]);
    const index = Array.from(quad.getIndex()?.array ?? []);
    /** What each corner puts into the point `s` and `t` of the way over the quad, as the GPU weighs them. */
    const weighedAt = (s: number, t: number): number[] => {
      for (let first = 0; first < index.length; first += 3) {
        const [a, b, c] = index.slice(first, first + 3) as [number, number, number];
        const [ax, , az] = corners[a] as [number, number, number];
        const [bx, , bz] = corners[b] as [number, number, number];
        const [cx, , cz] = corners[c] as [number, number, number];
        const whole = (bx - ax) * (cz - az) - (cx - ax) * (bz - az);
        const ofB = ((s - ax) * (cz - az) - (cx - ax) * (t - az)) / whole;
        const ofC = ((bx - ax) * (t - az) - (s - ax) * (bz - az)) / whole;
        if (Math.min(ofB, ofC, 1 - ofB - ofC) < -1e-9) continue;
        return corners.map((_, at) =>
          at === a ? 1 - ofB - ofC : at === b ? ofB : at === c ? ofC : 0,
        );
      }
      throw new Error('the quad has a hole');
    };
    const between = (text: string, from: string, to: string): string => {
      const [start, end] = [text.indexOf(from), text.indexOf(to)];
      if (start < 0 || end < start) throw new Error(`the shader has no ${from}`);
      return text.slice(start, end);
    };
    // The shipped text of a corner of the quad, of the heights a point is cast
    // from, of how many of them are read and where, and of one read of the
    // picture; the loop round the read is this test's own, and so is what the
    // GPU does between the corners (`weighedAt`). ⚠️ The corner's lines are
    // never worked out at a point on the road: they are right there only while
    // they are straight over the quad, which is what this holds (#4877).
    const corner = (gives: string, value: string): string => `
${gives}(vec3 position, vec4 oylThrow, vec4 oylBounds, vec2 oylRim, vec2 oylTaper) {
  vec2 vOylGround = vec2(0.0);
  vec2 vOylThrow = vec2(0.0);
  vec2 vOylLow = vec2(0.0);
  vec2 vOylHigh = vec2(0.0);
  vec2 vOylEnds = vec2(0.0);
  ${between(vertexShader, 'float margin =', 'vOylOften = max(')}
  return ${value};
}`;
    const program = new GlslProgram(`
${corner('vec4 cornerLines', 'vec4(vOylLow, vOylHigh)')}
${corner('vec4 cornerPlace', 'vec4(vOylEnds, vOylGround)')}
vec2 heights(vec2 vOylLow, vec2 vOylHigh, vec2 vOylEnds, vec4 oylBounds) {
  ${between(fragmentShader, 'float height = oylBounds.z;', 'float contact =')}
  return vec2(low, high);
}
float often(vec4 oylThrow, vec3 oylReads) {
  float vOylOften = 0.0;
  ${between(vertexShader, 'vOylOften = max(', 'vec4 at =')}
  return vOylOften;
}
float tapsOf(float range, float vOylOften, vec3 oylReads) {
  ${between(fragmentShader, 'float taps =', 'for (float tap')}
  return taps;
}
float heightOf(float tap, float taps, float low, float range, vec3 oylReads) {
  ${between(fragmentShader, 'float along = tap', 'vec2 texel =')}
  return y;
}
float read(vec2 vOylGround, vec2 vOylThrow, vec2 oylRim, float y, float reach, vec2 texel) {
  ${between(fragmentShader, 'float soft =', 'cover = max(').replaceAll('texel.g', 'texel.y')}
  return inside;
}
float edgeOf(vec4 oylBounds, vec2 oylRim) {
  float margin = ${String(SILHOUETTE_MARGIN_METRES)};
  ${between(vertexShader, 'float edge =', 'float across =')}
  return edge;
}`);
    for (const cast of [false, true]) {
      belt.setDusk(cast);
      const of = belt.silhouette;
      const { zMin, zMax, height, reach } = of.bounds;
      const bounds = [zMin, zMax, height, reach];
      const rim = [of.rim.perMetre, of.rim.outside];
      const taper = [of.taper.from, of.taper.grows];
      const reads = [of.rim.most, of.rim.perShadowMetre, of.rim.foot];
      // The sun of a clear day, and dusk's 8°, from either side.
      for (const thrown of [
        { x: 0.5, z: 0.3 },
        { x: 7, z: 1 },
        { x: -7, z: -1 },
        // Along the bicycle, where a point is cast on from the most heights.
        { x: 0.2, z: 7 },
      ]) {
        const area = silhouetteFootprint(of, thrown, {
          acrossMin: 0,
          acrossMax: 0,
          alongMin: 0,
          alongMax: 0,
        });
        expect(program.call('edgeOf', bounds, rim)).toBeCloseTo(
          Math.min(0, height * thrown.x) - area.acrossMin,
          6,
        );
        const atCorners = corners.map((position) =>
          ['cornerLines', 'cornerPlace'].flatMap(
            (name) =>
              program.call(
                name,
                position,
                [thrown.x, thrown.z, 0, 0],
                bounds,
                rim,
                taper,
              ) as number[],
          ),
        );
        /** What reaches the fragment at a point on the road: the lines, the ends and the point. */
        const reaching = (across: number, along: number): number[] => {
          const weights = weighedAt(
            (across - area.acrossMin) / (area.acrossMax - area.acrossMin),
            (along - area.alongMin) / (area.alongMax - area.alongMin),
          );
          return Array.from({ length: 8 }, (_, at) =>
            weights.reduce((sum, weight, of) => sum + weight * (atCorners[of]?.[at] as number), 0),
          );
        };
        const often = program.call('often', [thrown.x, thrown.z, 0, 0], reads) as number;
        let covered = 0;
        for (let across = area.acrossMin; across <= area.acrossMax; across += 0.31) {
          // Off the quad's own edge: from it, one point of the 3 131 reads on the
          // line between two texels, where the last bit picks one or the other.
          for (let along = area.alongMin + 0.01; along <= area.alongMax; along += 0.23) {
            const reached = reaching(across, along);
            const ground = reached.slice(6);
            expect(ground[0]).toBeCloseTo(across, 6);
            expect(ground[1]).toBeCloseTo(along, 6);
            const sun = [thrown.x, thrown.z];
            const [low, high] = program.call(
              'heights',
              ...[reached.slice(0, 2), reached.slice(2, 4), reached.slice(4, 6), bounds],
            ) as [number, number];
            let cover = 0;
            const range = high - low;
            const taps = range <= 0 ? 0 : (program.call('tapsOf', range, often, reads) as number);
            for (let tap = 0.5; tap < taps; tap += 1) {
              const y = program.call('heightOf', tap, taps, low, range, reads) as number;
              const u = (along - y * thrown.z - zMin) / (zMax - zMin);
              if (u < 0 || u >= 1 || y >= height) continue;
              const texel =
                (Math.floor((y / height) * SILHOUETTE_UP_TEXELS) * SILHOUETTE_ALONG_TEXELS +
                  Math.floor(u * SILHOUETTE_ALONG_TEXELS)) *
                2;
              const [red, green] = [of.texels[texel], of.texels[texel + 1]].map(
                (each) => (each as number) / 255,
              ) as [number, number];
              const inside = program.call('read', ground, sun, rim, y, reach, [red, green]);
              cover = Math.max(cover, red * (inside as number));
              if (cover > SILHOUETTE_COVERED) break;
            }
            expect(cover).toBeCloseTo(silhouetteCoverage(of, thrown, across, along), 6);
            if (cover > 0.5) covered += 1;
          }
        }
        // Not vacuous: some of those points are in the shadow.
        expect(covered).toBeGreaterThan(2);
      }
    }
  });

  it('draws a blurred wheel’s haze as one more instance of the same mesh, whether or not a silhouette is drawn — #5037', () => {
    const belt = new RiderSilhouetteBelt({ day: silhouette, dusk });
    const plain = belt.mesh.matrix.clone().identity();
    const wheels = [plain.clone().makeTranslation(1, 2, 3), plain.clone().makeTranslation(4, 5, 6)];
    const both = (haze: (wheel: typeof plain, share: number) => void): void => {
      haze(wheels[0] ?? plain, 0.5);
      // One that is not blurred takes no instance.
      haze(plain, 0);
      haze(wheels[1] ?? plain, 1);
    };
    const told = belt.mesh.geometry.getAttribute('oylThrow');
    const hazes = (): readonly number[] =>
      Array.from({ length: belt.mesh.count }, (_, at) => told.getW(at));
    const at4 = (slot: number): readonly number[] =>
      Array.from(belt.mesh.instanceMatrix.array).slice(16 * slot, 16 * slot + 16);
    // Hidden, as on a rung that casts none: the hazes alone.
    belt.place([at('rider', 0)], sun, undefined, both);
    expect(hazes()).toEqual([0.5, 1]);
    expect(belt.mesh.visible).toBe(true);
    belt.setShown(true);
    belt.place([at('rider', 0), at('bot', 50)], sun, undefined, both);
    expect(hazes()).toEqual([0.5, 1, 0, 0]);
    expect([at4(0), at4(1)]).toEqual(wheels.map((each) => each.toArray()));
    expect(at4(3)[14]).toBeCloseTo(50, 5);
    // Hidden again, the wheels stay; and nothing of a view that is put away.
    belt.setShown(false);
    expect(hazes()).toEqual([0.5, 1]);
    expect(belt.mesh.visible).toBe(true);
    belt.setShown(true);
    belt.clear();
    expect(belt.mesh.count).toBe(0);
    expect(belt.mesh.visible).toBe(false);
    // Nor of the last frame's, on one with no wheel turning.
    belt.place([], sun, undefined, both);
    belt.place([], sun);
    expect(belt.mesh.visible).toBe(false);
  });

  it('has room for every silhouette and every haze at once — #5037', () => {
    const belt = new RiderSilhouetteBelt({ day: silhouette, dusk });
    belt.setShown(true);
    const riders = Array.from({ length: STYLISED_RIDER_SLOTS + 5 }, (_, z) => at('remote', z));
    const hazes = belt.mesh.instanceMatrix.count - STYLISED_RIDER_SLOTS;
    // Two wheels of each realistic rider: the three, the room's two and the scenery's.
    expect(hazes).toBeGreaterThanOrEqual(2 * (3 + REALISTIC_REMOTE_RIDERS));
    belt.place(riders, sun, undefined, (haze) => {
      for (let wheel = 0; wheel < hazes; wheel += 1) haze(belt.mesh.matrix, 1);
    });
    expect(belt.mesh.count).toBe(hazes + STYLISED_RIDER_SLOTS);
  });

  it('paints a haze black by how much of what is behind it the spokes hide, about its own hub, from either side in one call — #5037', () => {
    const belt = new RiderSilhouetteBelt({ day: silhouette, dusk });
    const material = belt.mesh.material as unknown as {
      vertexShader: string;
      fragmentShader: string;
      side: number;
      forceSinglePass: boolean;
    };
    // Two-sided in ONE pass: three draws a transparent two-sided mesh twice otherwise.
    expect(material.side).toBe(DOUBLE_SIDE);
    expect(material.forceSinglePass).toBe(true);
    const { vertexShader, fragmentShader } = material;
    const place = /vOylHaze = [^;]*;/.exec(vertexShader)?.[0] ?? '';
    const [lit] = /if \(vOylHaze\.z > 0\.0\) \{[^}]*\}/.exec(fragmentShader) ?? [''];
    const program = new GlslProgram(`
${fragmentShader.slice(fragmentShader.indexOf('float oylWheelHaze('), fragmentShader.indexOf('void main()'))}
vec3 corner(vec3 position, vec4 oylThrow) {
  vec3 vOylHaze = vec3(0.0);
  ${place}
  return vOylHaze;
}
vec4 paint(vec3 vOylHaze) {
  vec4 gl_FragColor = vec4(0.5);
  ${lit.replace('return;', 'return gl_FragColor;')}
  return gl_FragColor;
}`);
    // The square's corners go to a square about the hub, in the wheel's own plane.
    const corners = belt.mesh.geometry.getAttribute('position');
    const R = WHEEL_HAZE_RADIUS_METRES;
    const reached = Array.from({ length: corners.count }, (_, each) => {
      const [y, z, share] = program.call(
        'corner',
        [corners.getX(each), corners.getY(each), corners.getZ(each)],
        [0, 0, 0, 0.6],
      ) as [number, number, number];
      expect(share).toBe(0.6);
      expect([Math.abs(y), Math.abs(z)]).toEqual([R, R]);
      return `${String(Math.sign(y))},${String(Math.sign(z))}`;
    });
    expect(new Set(reached).size).toBe(4);
    expect(vertexShader).toContain(
      'gl_Position = projectionMatrix * viewMatrix * modelMatrix * instanceMatrix * vec4(0.0, vOylHaze.xy, 1.0);',
    );
    for (const [y, z] of [
      [0.03, 0],
      [0, 0.1],
      [-0.12, 0.16],
      [0.26, 0.26],
    ] as const) {
      expect(program.call('paint', [y, z, 0.6])).toEqual([
        0,
        0,
        0,
        expect.closeTo(0.6 * wheelHaze(Math.hypot(y, z)), 12),
      ]);
    }
    // A silhouette's pixel goes past it untouched.
    expect(program.call('paint', [0.1, 0, 0])).toEqual([0.5, 0.5, 0.5, 0.5]);
  });

  it('draws nothing until it is shown, and nothing once it is hidden', () => {
    const belt = new RiderSilhouetteBelt({ day: silhouette, dusk });
    belt.place([at('rider', 0)], sun);
    expect(belt.mesh.count).toBe(0);
    expect(belt.mesh.visible).toBe(false);
    belt.setShown(true);
    belt.place([at('rider', 0)], sun);
    expect(belt.mesh.count).toBe(1);
    belt.setShown(false);
    expect(belt.mesh.count).toBe(0);
    expect(belt.mesh.visible).toBe(false);
  });

  it('wears one constructed material: transparent, writing no depth, depth-TESTED, unfogged, with the silhouette as its one texture', () => {
    const belt = new RiderSilhouetteBelt({ day: silhouette, dusk });
    const material = belt.mesh.material as unknown as {
      transparent: boolean;
      depthWrite: boolean;
      depthTest: boolean;
      fog: boolean;
      uniforms: Record<
        string,
        { value: { image?: { data: Uint8Array; width: number; height: number } } }
      >;
    };
    expect(isConstructedMaterial(belt.mesh.material as never)).toBe(true);
    expect(belt.wears(belt.mesh.material as never)).toBe(true);
    expect(material.transparent).toBe(true);
    expect(material.depthWrite).toBe(false);
    expect(material.depthTest).toBe(true);
    expect(material.fog).toBe(false);
    const image = material.uniforms['oylSilhouette']?.value.image;
    expect(image?.width).toBe(SILHOUETTE_ALONG_TEXELS);
    expect(image?.height).toBe(SILHOUETTE_UP_TEXELS);
    expect(image?.data).toBe(silhouette.texels);
    expect(image?.data.byteLength).toBe(SILHOUETTE_TEXTURE_BYTES);
  });
});
