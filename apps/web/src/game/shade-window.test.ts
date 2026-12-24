// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * `shade-window.ts` — #4682, ADR 0117 D-5: where the window of shade lies,
 * when it is drawn again, which piece of a bake a frame does, what stands in
 * for a plant and a building, and the receivers' arithmetic held to the GLSL
 * three is handed.
 *
 * What the GPU then draws is held in the pinned Chromium by
 * `game.browser.spec.ts` §"#4682", and `shade-drawing.test.ts` holds the
 * passes a bake makes.
 */

import { describe, expect, it } from 'vitest';

import { glslFunction } from './glsl-testing';
import { blobCasters, type BlobCaster } from './ground-blob';
import {
  BOX_SUNK_METRES,
  boxPlacement,
  CROWN_LUMPS,
  CROWN_MIDDLE_SHARE,
  CROWN_TALL_SHARE,
  crownPlacement,
  SHADE_ABOVE,
  SHADE_CANOPY_SKY,
  SHADE_CAST_VERTEX,
  SHADE_EDGE_SHARE,
  SHADE_FLECK_FLOOR,
  SHADE_PIECES,
  SHADE_PLACEMENT_FLOATS,
  SHADE_REBAKE_METRES,
  SHADE_RECEIVER_GLSL,
  SHADE_RECEIVER_SAMPLES,
  SHADE_SOFTEN_FRAGMENT,
  SHADE_SUN,
  SHADE_WALL_SKY,
  ShadeSchedule,
  SOFTEN_WEIGHTS,
  shadeBakeDue,
  shadeEdge,
  shadeFilePlace,
  shadeLit,
  shadeSky,
  shadeSpan,
  shadeUv,
  shadeWindowAt,
  shadeWindowBytes,
  softenStep,
  sunAxes,
  type ShadeFile,
  type ShadePiece,
  type ShadeVector,
} from './shade-window';

const dot = (a: ShadeVector, b: ShadeVector): number => a.x * b.x + a.y * b.y + a.z * b.z;

/** A morning sun from the south-east, as `world.ts` hands one: a unit vector toward it. */
const SUN: ShadeVector = ((): ShadeVector => {
  const raw = { x: -0.5, y: 0.62, z: -0.6 };
  const length = Math.hypot(raw.x, raw.y, raw.z);
  return { x: raw.x / length, y: raw.y / length, z: raw.z / length };
})();

const RIDER: ShadeVector = { x: 1234.5, y: 87.25, z: -4321.75 };

const floatOf = (value: number | readonly [number, number, number]): number => {
  if (typeof value !== 'number') throw new Error('the GLSL returned a vec3');
  return value;
};

describe('the sun’s two axes — #4682', () => {
  it('are unit vectors square to the sun and to each other, the first level', () => {
    const { u, v, toward } = sunAxes(SUN);
    expect(dot(u, u)).toBeCloseTo(1, 12);
    expect(dot(v, v)).toBeCloseTo(1, 12);
    expect(dot(u, toward)).toBeCloseTo(0, 12);
    expect(dot(v, toward)).toBeCloseTo(0, 12);
    expect(dot(u, v)).toBeCloseTo(0, 12);
    expect(u.y).toBe(0);
    // And `v` runs up the picture: a higher point reads a higher row.
    expect(v.y).toBeGreaterThan(0);
  });

  it('are a function of the sun’s direction alone, whatever its length', () => {
    const long = sunAxes({ x: SUN.x * 7, y: SUN.y * 7, z: SUN.z * 7 });
    const unit = sunAxes(SUN);
    for (const axis of ['u', 'v', 'toward'] as const) {
      expect(long[axis].x).toBeCloseTo(unit[axis].x, 12);
      expect(long[axis].y).toBeCloseTo(unit[axis].y, 12);
      expect(long[axis].z).toBeCloseTo(unit[axis].z, 12);
    }
  });

  it('are still two unit vectors square to a sun straight overhead', () => {
    const { u, v } = sunAxes({ x: 0, y: 1, z: 0 });
    expect(u).toEqual({ x: 1, y: 0, z: 0 });
    expect(dot(v, v)).toBeCloseTo(1, 12);
    expect(dot(u, v)).toBeCloseTo(0, 12);
    expect(v.y).toBeCloseTo(0, 12);
  });
});

describe('the window about the rider — #4682', () => {
  it('puts the rider within half a texel of the middle of both textures', () => {
    const window = shadeWindowAt(RIDER, SUN);
    for (const [projection, texture] of [
      [window.sun, SHADE_SUN],
      [window.above, SHADE_ABOVE],
    ] as const) {
      const [u, v] = shadeUv(projection, RIDER);
      const half = 0.5 / texture.texels;
      expect(Math.abs(u - 0.5)).toBeLessThanOrEqual(half + 1e-12);
      expect(Math.abs(v - 0.5)).toBeLessThanOrEqual(half + 1e-12);
      expect(projection.span).toBe(shadeSpan(texture));
    }
    expect(window.centre).toEqual(RIDER);
    expect(window.toward.x).toBeCloseTo(SUN.x, 12);
  });

  it('puts each corner a whole number of texels from the frame’s origin', () => {
    const window = shadeWindowAt(RIDER, SUN);
    for (const [projection, texture] of [
      [window.sun, SHADE_SUN],
      [window.above, SHADE_ABOVE],
    ] as const) {
      for (const corner of [projection.minU, projection.minV]) {
        const texels = corner / texture.texelMetres;
        expect(Math.abs(texels - Math.round(texels))).toBeLessThan(1e-9);
      }
    }
  });

  it('reads one piece of the world from the same texel in two bakes of a ride', () => {
    // The property that keeps what is near the rider still: a tree's shadow is
    // cast into the same texels of the next window as of this one.
    const first = shadeWindowAt(RIDER, SUN);
    const tree: ShadeVector = { x: RIDER.x + 31.7, y: RIDER.y + 6.2, z: RIDER.z - 12.9 };
    for (const moved of [3.3, SHADE_REBAKE_METRES, 61.7, 140]) {
      const next = shadeWindowAt(
        { x: RIDER.x + moved * 0.6, y: RIDER.y + 1.1, z: RIDER.z + moved * 0.8 },
        SUN,
      );
      for (const [a, b, texture] of [
        [first.sun, next.sun, SHADE_SUN],
        [first.above, next.above, SHADE_ABOVE],
      ] as const) {
        const [u0, v0] = shadeUv(a, tree);
        const [u1, v1] = shadeUv(b, tree);
        for (const shift of [(u0 - u1) * texture.texels, (v0 - v1) * texture.texels]) {
          expect(Math.abs(shift - Math.round(shift)), String(moved)).toBeLessThan(1e-7);
        }
      }
    }
  });

  it('reads a point and its shadow on the ground from the same texel of the sun’s texture', () => {
    const { sun, above } = shadeWindowAt(RIDER, SUN);
    const crown: ShadeVector = { x: RIDER.x + 14, y: RIDER.y + 9, z: RIDER.z + 22 };
    // Down the sun's own line to the rider's level.
    const fall = (crown.y - RIDER.y) / SUN.y;
    const shadow: ShadeVector = {
      x: crown.x - SUN.x * fall,
      y: RIDER.y,
      z: crown.z - SUN.z * fall,
    };
    const [cu, cv] = shadeUv(sun, crown);
    const [su, sv] = shadeUv(sun, shadow);
    expect(su).toBeCloseTo(cu, 12);
    expect(sv).toBeCloseTo(cv, 12);
    // And it is thrown AWAY from the sun: from above, the shadow is not under the crown.
    expect(shadeUv(above, shadow)[0]).not.toBeCloseTo(shadeUv(above, crown)[0], 4);
    // From above a point and the ground straight under it are one texel.
    const under: ShadeVector = { x: crown.x, y: RIDER.y, z: crown.z };
    expect(shadeUv(above, under)).toEqual(shadeUv(above, crown));
  });

  it('keeps the sun’s shade whole to 155 m from the rider just before a re-bake', () => {
    const half = shadeSpan(SHADE_SUN) / 2;
    const whole = half - SHADE_EDGE_SHARE * shadeSpan(SHADE_SUN) - SHADE_REBAKE_METRES;
    expect(whole).toBeGreaterThanOrEqual(155);
    // The one from above reaches further still, so cover is never cut before shadow is.
    expect(shadeSpan(SHADE_ABOVE) * (0.5 - SHADE_EDGE_SHARE)).toBeGreaterThan(
      half - SHADE_EDGE_SHARE * shadeSpan(SHADE_SUN),
    );
  });
});

describe('when the window is drawn again — #4682', () => {
  const shown = shadeWindowAt(RIDER, SUN);
  const at = (metres: number): ShadeVector => ({ x: RIDER.x + metres, y: RIDER.y, z: RIDER.z });

  it('is due with nothing shown', () => {
    expect(shadeBakeDue(undefined, RIDER, SUN)).toBe(true);
  });

  it('is due once the rider is 24 m from where the shown one was baked, and not before', () => {
    expect(SHADE_REBAKE_METRES).toBe(24);
    expect(shadeBakeDue(shown, RIDER, SUN)).toBe(false);
    expect(shadeBakeDue(shown, at(SHADE_REBAKE_METRES - 0.01), SUN)).toBe(false);
    expect(shadeBakeDue(shown, at(SHADE_REBAKE_METRES), SUN)).toBe(true);
    expect(shadeBakeDue(shown, at(-SHADE_REBAKE_METRES - 5), SUN)).toBe(true);
    // A climb counts: straight up is as far from the bake as along.
    expect(shadeBakeDue(shown, { ...RIDER, y: RIDER.y + SHADE_REBAKE_METRES }, SUN)).toBe(true);
  });

  it('is due when the sun has moved, and not when only its length has', () => {
    expect(shadeBakeDue(shown, RIDER, { x: SUN.x * 3, y: SUN.y * 3, z: SUN.z * 3 })).toBe(false);
    const lower = { x: SUN.x, y: SUN.y * 0.5, z: SUN.z };
    expect(shadeBakeDue(shown, RIDER, lower)).toBe(true);
  });
});

describe('a bake, one piece a frame — #4682', () => {
  const ride = (
    schedule: ShadeSchedule,
    rider: ShadeVector,
    frames: number,
  ): (ShadePiece | undefined)[] =>
    Array.from({ length: frames }, () => schedule.step(rider, SUN)?.piece);

  it('does the eight pieces in order, one a frame, and shows the window only when it is whole', () => {
    const schedule = new ShadeSchedule();
    expect(schedule.shown).toBeUndefined();
    const pieces: (ShadePiece | undefined)[] = [];
    for (let frame = 0; frame < SHADE_PIECES.length; frame += 1) {
      // Not shown until the last piece has been handed out.
      expect(schedule.shown, String(frame)).toBeUndefined();
      pieces.push(schedule.step(RIDER, SUN)?.piece);
    }
    expect(pieces).toEqual([...SHADE_PIECES]);
    expect(pieces[0]).toBe('gather');
    expect(pieces.at(-1)).toBe('show');
    expect(schedule.shown?.centre).toEqual(RIDER);
    expect(schedule.bakes).toBe(1);
    // The matrices are written on a frame that draws nothing, and no frame both casts and softens.
    expect(new Set(pieces).size).toBe(SHADE_PIECES.length);
  });

  it('does nothing on a frame with no bake due, which is most of them', () => {
    const schedule = new ShadeSchedule();
    ride(schedule, RIDER, SHADE_PIECES.length);
    expect(ride(schedule, RIDER, 40)).toEqual(Array.from({ length: 40 }, () => undefined));
    const near = { ...RIDER, x: RIDER.x + SHADE_REBAKE_METRES - 1 };
    expect(ride(schedule, near, 5)).toEqual(Array.from({ length: 5 }, () => undefined));
    expect(schedule.bakes).toBe(1);
  });

  it('finishes a bake for the window it was started for, and starts the next the frame after', () => {
    const schedule = new ShadeSchedule();
    const started = schedule.step(RIDER, SUN);
    const far = { ...RIDER, z: RIDER.z + 90 };
    const rest = Array.from({ length: SHADE_PIECES.length - 1 }, () => schedule.step(far, SUN));
    // Every piece of the first bake is for the first window, though the rider has moved on.
    for (const step of rest) expect(step?.window).toBe(started?.window);
    expect(rest.map((step) => step?.piece)).toEqual(SHADE_PIECES.slice(1));
    expect(schedule.shown).toBe(started?.window);
    // And the next is for where the rider now is.
    const next = schedule.step(far, SUN);
    expect(next?.piece).toBe('gather');
    expect(next?.window.centre).toEqual(far);
    expect(next?.window).not.toBe(started?.window);
  });

  it('bakes again after 24 m, and keeps showing the last whole window until the new one is', () => {
    const schedule = new ShadeSchedule();
    ride(schedule, RIDER, SHADE_PIECES.length);
    const first = schedule.shown;
    const on = { ...RIDER, x: RIDER.x + SHADE_REBAKE_METRES };
    for (let frame = 0; frame < SHADE_PIECES.length - 1; frame += 1) {
      expect(schedule.step(on, SUN)?.piece).toBe(SHADE_PIECES[frame]);
      expect(schedule.shown).toBe(first);
    }
    expect(schedule.step(on, SUN)?.piece).toBe('show');
    expect(schedule.shown?.centre).toEqual(on);
    expect(schedule.bakes).toBe(2);
  });

  it('forgets every bake when told the textures are gone', () => {
    const schedule = new ShadeSchedule();
    ride(schedule, RIDER, 3);
    schedule.reset();
    expect(schedule.shown).toBeUndefined();
    // From the start again, not from the fourth piece of a bake whose targets are gone.
    expect(schedule.step(RIDER, SUN)?.piece).toBe('gather');
  });
});

describe('what stands in for a plant and a building — #4682', () => {
  const caster = (over: Partial<BlobCaster>): BlobCaster => ({
    ...(blobCasters(1).casters[0] as BlobCaster),
    ...over,
  });

  it('casts a plant as a crown as wide as its footprint, its middle 0.6 of its height up', () => {
    const into = new Float64Array(SHADE_PLACEMENT_FLOATS);
    crownPlacement(caster({ x: 10, y: 3, z: -20, halfAcross: 2.5, height: 12 }), into);
    expect([into[0], into[2]]).toEqual([10, -20]);
    expect(into[1]).toBeCloseTo(3 + 12 * CROWN_MIDDLE_SHARE, 12);
    expect([into[4], into[6]]).toEqual([2.5, 2.5]);
    expect(into[5]).toBeCloseTo(12 * CROWN_TALL_SHARE, 12);
    // The crown reaches the plant's top and stops short of the ground under it.
    expect(CROWN_MIDDLE_SHARE + CROWN_TALL_SHARE).toBeGreaterThanOrEqual(1);
    expect(CROWN_MIDDLE_SHARE - CROWN_TALL_SHARE).toBeGreaterThan(0);
  });

  it('turns each crown by where it stands, the same every time', () => {
    const into = new Float64Array(SHADE_PLACEMENT_FLOATS);
    const turnAt = (x: number, z: number): number => {
      crownPlacement(caster({ x, z, halfAcross: 1, height: 5 }), into);
      return into[3] as number;
    };
    const turns = [turnAt(10, 20), turnAt(18, 20), turnAt(10, 31), turnAt(-4, 7)];
    for (const turn of turns) {
      expect(turn).toBeGreaterThanOrEqual(0);
      expect(turn).toBeLessThan(Math.PI * 2);
    }
    expect(new Set(turns.map((turn) => turn.toFixed(3))).size).toBe(4);
    expect(turnAt(10, 20)).toBe(turns[0]);
  });

  it('keeps every lump of a crown inside the unit crown the placement scales', () => {
    expect(CROWN_LUMPS).toHaveLength(4);
    for (const [x, y, z, radius] of CROWN_LUMPS) {
      expect(Math.hypot(x, y, z) + radius).toBeLessThanOrEqual(1.05);
    }
  });

  it('casts a building as its footprint’s box, from under its foot to its top, about its own middle', () => {
    const into = new Float64Array(SHADE_PLACEMENT_FLOATS);
    // Facing +x (a quarter turn), its footprint's middle 3 m along that from where it stands.
    boxPlacement(
      caster({
        x: 100,
        y: 5,
        z: 50,
        yaw: Math.PI / 2,
        round: false,
        halfAlong: 6,
        halfAcross: 4,
        centreAlong: 3,
        height: 9,
      }),
      into,
    );
    expect(into[0]).toBeCloseTo(103, 12);
    expect(into[2]).toBeCloseTo(50, 12);
    expect(into[3]).toBe(Math.PI / 2);
    // A unit cube scaled: across on its x, along on its z, before the turn.
    expect([into[4], into[6]]).toEqual([8, 12]);
    expect(into[5]).toBe(9 + BOX_SUNK_METRES);
    // Its top is the building's top and its foot is sunk.
    expect((into[1] as number) + (into[5] as number) / 2).toBeCloseTo(5 + 9, 12);
    expect((into[1] as number) - (into[5] as number) / 2).toBeCloseTo(5 - BOX_SUNK_METRES, 12);
  });
});

describe('the receivers’ arithmetic, held to the GLSL three is handed — #4682', () => {
  const edge = glslFunction(SHADE_RECEIVER_GLSL, 'oylShadeEdge');
  const lit = glslFunction(SHADE_RECEIVER_GLSL, 'oylShadeLit');
  const sky = glslFunction(SHADE_RECEIVER_GLSL, 'oylShadeSky');
  const steps = [0, 0.01, 0.03, 0.0625, 0.1, 0.3, 0.5, 0.77, 0.94, 0.97, 1];

  it('draws all of a texture’s shade in its middle and none at its edge or past it', () => {
    expect(shadeEdge(0.5, 0.5)).toBe(1);
    expect(shadeEdge(SHADE_EDGE_SHARE, 0.5)).toBe(1);
    expect(shadeEdge(0.5, 1 - SHADE_EDGE_SHARE)).toBeCloseTo(1, 12);
    for (const [u, v] of [
      [0, 0.5],
      [1, 0.5],
      [0.5, 0],
      [0.5, 1],
      [-0.2, 0.5],
      [0.5, 1.7],
      [3, 3],
    ] as const) {
      expect(shadeEdge(u, v), `${String(u)},${String(v)}`).toBe(0);
    }
    // Eased, and by the NEARER edge.
    expect(shadeEdge(SHADE_EDGE_SHARE / 2, 0.5)).toBeCloseTo(0.5, 12);
    expect(shadeEdge(0.5, 1 - SHADE_EDGE_SHARE / 2)).toBeCloseTo(0.5, 12);
    expect(shadeEdge(SHADE_EDGE_SHARE / 2, SHADE_EDGE_SHARE / 4)).toBe(
      shadeEdge(0.5, SHADE_EDGE_SHARE / 4),
    );
  });

  it('matches the GLSL’s edge everywhere, inside the window and out', () => {
    for (const u of [-0.5, ...steps, 1.4]) {
      for (const v of [-0.5, ...steps, 1.4]) {
        expect(floatOf(edge(u, v)), `${String(u)},${String(v)}`).toBeCloseTo(shadeEdge(u, v), 12);
      }
    }
  });

  it('leaves open ground fully lit, and never takes more than 0.8 of the sun', () => {
    expect(SHADE_FLECK_FLOOR).toBe(0.8);
    for (const fleck of steps) {
      expect(shadeLit(0, fleck, 1)).toBe(1);
      for (const shade of steps) {
        expect(shadeLit(shade, fleck, 1)).toBeGreaterThanOrEqual(1 - SHADE_FLECK_FLOOR - 1e-12);
        expect(shadeLit(shade, fleck, 1)).toBeLessThanOrEqual(1);
      }
    }
    // A whole shadow takes 0.8 of the sun, and the noise does not reach its middle.
    expect(shadeLit(1, 0, 1)).toBeCloseTo(1 - SHADE_FLECK_FLOOR, 12);
    expect(shadeLit(1, 1, 1)).toBeCloseTo(1 - SHADE_FLECK_FLOOR, 12);
    // On a shadow's rim the noise draws MORE of it: the rim is broken into dapples.
    expect(shadeLit(0.5, 1, 1)).toBeLessThan(shadeLit(0.5, 0, 1));
    // Deeper shade is darker.
    expect(shadeLit(0.8, 0.3, 1)).toBeLessThan(shadeLit(0.4, 0.3, 1));
  });

  it('draws the weather’s share of a sun shadow, and none under a share of 0', () => {
    expect(shadeLit(1, 0.5, 0)).toBe(1);
    const clear = 1 - shadeLit(0.7, 0.4, 1);
    expect(1 - shadeLit(0.7, 0.4, 0.35)).toBeCloseTo(clear * 0.35, 12);
  });

  it('matches the GLSL’s sun term for every shade, fleck and share', () => {
    for (const shade of steps) {
      for (const fleck of [0, 0.25, 0.6, 1]) {
        for (const share of [0, 0.35, 1]) {
          expect(
            floatOf(lit(shade, fleck, share)),
            `${String(shade)},${String(fleck)},${String(share)}`,
          ).toBeCloseTo(shadeLit(shade, fleck, share), 12);
        }
      }
    }
  });

  it('dims the sky’s light green under a canopy and plainly beside a wall', () => {
    expect(shadeSky(0, 0)).toEqual([1, 1, 1]);
    expect(shadeSky(1, 0)).toEqual(SHADE_CANOPY_SKY);
    // Under leaves: less light, and green the most of what is left.
    const under = shadeSky(1, 0);
    expect(under[1]).toBeGreaterThan(under[0]);
    expect(under[1]).toBeGreaterThan(under[2]);
    expect(Math.max(...under)).toBeLessThan(1);
    // Beside a wall: every channel by the same share, no tint.
    const beside = shadeSky(0, 1);
    expect(beside[0]).toBeCloseTo(1 - SHADE_WALL_SKY, 12);
    expect(beside[1]).toBe(beside[0]);
    expect(beside[2]).toBe(beside[0]);
  });

  it('matches the GLSL’s sky term for every cover', () => {
    for (const canopy of steps) {
      for (const walls of [0, 0.4, 1]) {
        const drawn = sky(canopy, walls);
        if (typeof drawn === 'number') throw new Error('the GLSL returned a float');
        const twin = shadeSky(canopy, walls);
        for (const channel of [0, 1, 2] as const) {
          expect(drawn[channel]).toBeCloseTo(twin[channel], 12);
        }
      }
    }
  });

  it('reads neither texture through a rung’s texture bias, and breaks shade up only where there is some', () => {
    // `textureLod` at level 0: `texture2D` is redefined with the rung's bias in these programs.
    expect(SHADE_RECEIVER_SAMPLES).not.toContain('texture2D');
    expect(SHADE_RECEIVER_SAMPLES.split('textureLod(')).toHaveLength(3);
    const guarded = SHADE_RECEIVER_SAMPLES.indexOf('if ( oylShade > 0.0 )');
    expect(guarded).toBeGreaterThan(0);
    expect(SHADE_RECEIVER_SAMPLES.indexOf('oylShadeNoise(')).toBeGreaterThan(guarded);
    // The cast writes with the receivers' own formula.
    expect(SHADE_CAST_VERTEX).toContain('- oylShadeFrame.xy ) * oylShadeFrame.zw');
    expect(SHADE_RECEIVER_SAMPLES).toContain('- oylShadeSunFrame.xy ) * oylShadeSunFrame.zw');
  });
});

describe('the softening — #4682', () => {
  it('weighs nine taps to one, the middle heaviest', () => {
    const [middle, ...outer] = SOFTEN_WEIGHTS;
    const sum = (middle ?? 0) + 2 * outer.reduce((total, weight) => total + weight, 0);
    expect(sum).toBeCloseTo(1, 3);
    for (let tap = 1; tap < SOFTEN_WEIGHTS.length; tap += 1) {
      expect(SOFTEN_WEIGHTS[tap]).toBeLessThan(SOFTEN_WEIGHTS[tap - 1] as number);
    }
    // Every weight is in the pass, the outer four twice (once either side).
    for (const weight of SOFTEN_WEIGHTS) expect(SHADE_SOFTEN_FRAGMENT).toContain(String(weight));
    expect(SHADE_SOFTEN_FRAGMENT.split('texture2D(')).toHaveLength(10);
  });

  it('reaches as far as each texture is softened, in that texture’s own texels', () => {
    // The outermost tap is four steps out: 1.6 m of the sun's and 5 m of the one from above.
    expect(softenStep(SHADE_SUN) * 4 * shadeSpan(SHADE_SUN)).toBeCloseTo(1.6, 12);
    expect(softenStep(SHADE_ABOVE) * 4 * shadeSpan(SHADE_ABOVE)).toBeCloseTo(5, 12);
  });
});

describe('what the window costs — #4682', () => {
  it('holds three targets of each size at four bytes a texel: 3 932 160 bytes', () => {
    expect([SHADE_SUN.texels, SHADE_ABOVE.texels]).toEqual([512, 256]);
    expect(shadeWindowBytes()).toBe(3 * 4 * (512 * 512 + 256 * 256));
    expect(shadeWindowBytes()).toBe(3_932_160);
  });
});

describe('the same two textures from a file — #4682, ADR 0117 D-5.6', () => {
  const axes = sunAxes(SUN);
  const triple = (v: ShadeVector): [number, number, number] => [v.x, v.y, v.z];
  const file = (over: Partial<ShadeFile> = {}): ShadeFile => ({
    toward: triple(axes.toward),
    sun: { u: triple(axes.u), v: triple(axes.v), minU: -900, minV: -700, span: 3000 },
    above: { minX: RIDER.x - 1000, minZ: RIDER.z - 1000, span: 2000 },
    ...over,
  });

  it('places a file’s two textures where the file says, at whatever size they are', () => {
    const place = shadeFilePlace(file());
    expect(place.sun).toEqual({ u: axes.u, v: axes.v, minU: -900, minV: -700, span: 3000 });
    expect(place.above.minU).toBe(RIDER.x - 1000);
    expect(place.above.minV).toBe(RIDER.z - 1000);
    expect(place.above.span).toBe(2000);
    // From above along the frame's own x and z, as the device's is.
    expect(place.above.u).toEqual(shadeWindowAt(RIDER, SUN).above.u);
    expect(place.above.v).toEqual(shadeWindowAt(RIDER, SUN).above.v);
    expect(place.toward).toEqual(axes.toward);
  });

  it('refuses a file that would draw its shade in the wrong place', () => {
    const tilted = file({ sun: { ...file().sun, u: [0, 1, 0] } });
    expect(() => shadeFilePlace(tilted)).toThrow('three unit vectors square to each other');
    const long = file({ toward: [SUN.x * 2, SUN.y * 2, SUN.z * 2] });
    expect(() => shadeFilePlace(long)).toThrow('three unit vectors square to each other');
    expect(() => shadeFilePlace(file({ above: { ...file().above, span: 0 } }))).toThrow(
      'reach no ground',
    );
    expect(() => shadeFilePlace(file({ sun: { ...file().sun, span: -1 } }))).toThrow(
      'reach no ground',
    );
    expect(() => shadeFilePlace(file({ above: { ...file().above, minX: Number.NaN } }))).toThrow(
      'at no number',
    );
    expect(() =>
      shadeFilePlace(file({ sun: { ...file().sun, span: Number.POSITIVE_INFINITY } })),
    ).toThrow('at no number');
  });

  it('shows a file’s window wherever it covers the rider, and bakes nothing there', () => {
    const schedule = new ShadeSchedule();
    const held = shadeFilePlace(
      file({
        sun: {
          ...file().sun,
          minU: dot(RIDER, axes.u) - 1500,
          minV: dot(RIDER, axes.v) - 1500,
        },
      }),
    );
    schedule.hold(held);
    const first = schedule.step(RIDER, SUN);
    expect(first).toEqual({ piece: 'show', window: held });
    expect(schedule.shown).toBe(held);
    expect(schedule.fromFile).toBe(true);
    // And then nothing, however far the rider rides inside it.
    for (const moved of [1, SHADE_REBAKE_METRES, 400, 800]) {
      expect(schedule.step({ ...RIDER, x: RIDER.x + moved }, SUN), String(moved)).toBeUndefined();
    }
    expect(schedule.bakes).toBe(0);
  });

  it('bakes on the device again where the file does not reach, and goes back to the file where it does', () => {
    const schedule = new ShadeSchedule();
    const held = shadeFilePlace(
      file({
        sun: {
          ...file().sun,
          minU: dot(RIDER, axes.u) - 1500,
          minV: dot(RIDER, axes.v) - 1500,
        },
      }),
    );
    schedule.hold(held);
    schedule.step(RIDER, SUN);
    // 1 200 m east is past the file's reach from above (1 000 m either way).
    const outside = { ...RIDER, x: RIDER.x + 1200 };
    const pieces = Array.from({ length: SHADE_PIECES.length }, () => {
      const step = schedule.step(outside, SUN);
      return step?.piece;
    });
    expect(pieces).toEqual([...SHADE_PIECES]);
    expect(schedule.fromFile).toBe(false);
    expect(schedule.shown?.centre).toEqual(outside);
    // Back inside, part-way through the next device bake: the file again, at once.
    const further = { ...outside, x: outside.x + SHADE_REBAKE_METRES };
    expect(schedule.step(further, SUN)?.piece).toBe('gather');
    expect(schedule.step(RIDER, SUN)).toEqual({ piece: 'show', window: held });
    expect(schedule.fromFile).toBe(true);
    expect(schedule.step(RIDER, SUN)).toBeUndefined();
  });

  it('lets go of a file, and bakes on the device from the next frame', () => {
    const schedule = new ShadeSchedule();
    schedule.hold(
      shadeFilePlace(
        file({
          sun: { ...file().sun, minU: dot(RIDER, axes.u) - 1500, minV: dot(RIDER, axes.v) - 1500 },
        }),
      ),
    );
    schedule.step(RIDER, SUN);
    schedule.hold(undefined);
    expect(schedule.shown).toBeUndefined();
    expect(schedule.fromFile).toBe(false);
    expect(schedule.step(RIDER, SUN)?.piece).toBe('gather');
  });
});
