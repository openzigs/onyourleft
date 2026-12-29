// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The lamps' lanterns and the bicycles' rear lights, lit at dusk — #3408.
 *
 * What is held here, in jsdom, over the belts `three-renderer.ts` builds:
 * which vertices are marked lit (the stylised lantern, the realistic lamp's
 * lantern band, the saddle's back or the lamp under it on each bicycle and
 * nothing else); that
 * every material that draws them adds the one dusk light it reads, through the
 * ONE uniform the view writes; and that the view writes nought for every
 * weather but dusk, so a frame with no weather is today's frame. What needs a
 * GPU — that the glow reaches the drawing buffer — is the owner's tablet check
 * and the pictures in the pull request.
 */

import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { committedBicycle } from './aero-bike-testing';
import { RIDER_BICYCLE_PARTS, type RiderPart } from './bicycle';
import { REALISTIC_ROADSIDE_MODELS } from './realistic-assets';
import { roadsideFacts } from './realistic-bytes-testing';
import { northRoute } from './route-fixtures-testing';
import { scatterSeed } from './scatter';
import { FURNITURE_DRAW_METRES, streetsAt, type VillageStreet } from './streets';
import { corridorOrigin } from './terrain';
import {
  applyDuskGlows,
  DUSK_LIT_ATTRIBUTE,
  duskGlowLine,
  FurnitureBelt,
  LANTERN_BAND_FROM_TOP_METRES,
  realisticBicycleMeshes,
  RiderBelt,
  type DuskGlow,
} from './three-renderer';
import * as renderer from './three-renderer';
import { DUSK_LAMP_GLOW, DUSK_TAIL_LAMP_GLOW } from './weather-look';

const SHIPPED = fileURLToPath(new URL('../../public/realistic/', import.meta.url));
const lamp = roadsideFacts(join(SHIPPED, REALISTIC_ROADSIDE_MODELS.lamp));
const bag = roadsideFacts(join(SHIPPED, REALISTIC_ROADSIDE_MODELS.bag));
const tyre = roadsideFacts(join(SHIPPED, REALISTIC_ROADSIDE_MODELS.tyre));

/** A texture three would have loaded: the fields a material and a release read. */
function aTexture(): never {
  return { image: { width: 512, height: 512 }, dispose: () => undefined } as never;
}

const planks = { colour: aTexture(), normal: aTexture() };

interface Geometry {
  getAttribute(name: string): {
    readonly count: number;
    getX(at: number): number;
    getY(at: number): number;
    getZ(at: number): number;
  };
  hasAttribute(name: string): boolean;
}

/** Every vertex of `geometry` marked lit at dusk, with where it is and which way it faces. */
function litVertices(
  geometry: Geometry,
): readonly { x: number; y: number; z: number; normalZ: number }[] {
  expect(geometry.hasAttribute(DUSK_LIT_ATTRIBUTE)).toBe(true);
  const marks = geometry.getAttribute(DUSK_LIT_ATTRIBUTE);
  const position = geometry.getAttribute('position');
  const normal = geometry.getAttribute('normal');
  const lit = [];
  for (let at = 0; at < marks.count; at += 1) {
    const mark = marks.getX(at);
    // A mark is a 1 or a 0, nothing between.
    expect([0, 1]).toContain(mark);
    if (mark === 1) {
      lit.push({
        x: position.getX(at),
        y: position.getY(at),
        z: position.getZ(at),
        normalZ: normal.getZ(at),
      });
    }
  }
  return lit;
}

/** A shader as three hands one to `onBeforeCompile`, with every chunk the hooks here splice at. */
function aShader(): {
  uniforms: Record<string, { value: unknown }>;
  vertexShader: string;
  fragmentShader: string;
} {
  return {
    uniforms: {},
    vertexShader:
      '#include <common>\n#include <fog_pars_vertex>\nvoid main() {\n#include <uv_vertex>\n#include <beginnormal_vertex>\n#include <begin_vertex>\n#include <color_vertex>\n#include <project_vertex>\n#include <fog_vertex>\n}',
    fragmentShader:
      '#include <common>\n#include <fog_pars_fragment>\nvoid main() {\n#include <clipping_planes_fragment>\n#include <map_fragment>\n#include <color_fragment>\n#include <roughnessmap_fragment>\n#include <metalnessmap_fragment>\n#include <normal_fragment_begin>\n#include <normal_fragment_maps>\n#include <emissivemap_fragment>\n#include <lights_fragment_end>\n#include <aomap_fragment>\n#include <opaque_fragment>\n#include <fog_fragment>\n}',
  };
}

/** `material`'s shader, compiled through its hooks. */
function compiled(material: unknown): ReturnType<typeof aShader> {
  const shader = aShader();
  (material as { onBeforeCompile(shader: unknown, renderer: unknown): void }).onBeforeCompile(
    shader,
    undefined,
  );
  return shader;
}

/**
 * Holds a compiled shader to adding `light` once, to the fragment three has
 * just written from its light (`opaque_fragment`), in `main`.
 */
function expectGlows(material: unknown, light: DuskGlow): { value: unknown } {
  const shader = compiled(material);
  expect(shader.vertexShader).toContain(`attribute float ${DUSK_LIT_ATTRIBUTE};`);
  expect(shader.vertexShader).toContain(`vOylDuskLit = ${DUSK_LIT_ATTRIBUTE};`);
  expect(shader.fragmentShader).toContain(`uniform vec3 ${light};`);
  const line = duskGlowLine(light);
  expect(line).toBe(`gl_FragColor.rgb += ${light} * vOylDuskLit;`);
  expect(shader.fragmentShader.split(line)).toHaveLength(2);
  expect(shader.fragmentShader.indexOf(line)).toBeGreaterThan(
    shader.fragmentShader.indexOf('#include <opaque_fragment>'),
  );
  // Inside `main`, which the fog (three's, or #622's air in its place) ends.
  expect(shader.fragmentShader.indexOf(line)).toBeLessThan(shader.fragmentShader.lastIndexOf('}'));
  const uniform = shader.uniforms[light];
  if (uniform === undefined) throw new Error(`no ${light}`);
  return uniform;
}

const DUSK = { rain: false, dusk: true } as const;

describe('the dusk lights, written by the view — #3408', () => {
  it('lights the lanterns warm and the rear lights red at dusk, in rain too', () => {
    for (const weather of [DUSK, { rain: true, dusk: true }, { ...DUSK, overcast: true }]) {
      const written = applyDuskGlows(weather);
      expect(written.lamp).toEqual([...DUSK_LAMP_GLOW]);
      expect(written.tailLamp).toEqual([...DUSK_TAIL_LAMP_GLOW]);
    }
    // A lamp's light is warm, and a rear light is red.
    const [r, g, b] = DUSK_LAMP_GLOW;
    expect(r).toBeGreaterThan(g);
    expect(g).toBeGreaterThan(b);
    expect(b).toBeGreaterThan(0);
    const [red, green, blue] = DUSK_TAIL_LAMP_GLOW;
    expect(red).toBeGreaterThan(10 * Math.max(green, blue));
  });

  it('lights nothing in clear daylight, overcast or rain, nor with no weather: today’s frame', () => {
    for (const weather of [
      undefined,
      { rain: false, dusk: false },
      { rain: false, dusk: false, overcast: true },
      { rain: true, dusk: false },
    ]) {
      // After a dusk, so a frame that is no longer dusk is seen to write nought.
      applyDuskGlows(DUSK);
      const written = applyDuskGlows(weather);
      expect(written.lamp, JSON.stringify(weather)).toEqual([0, 0, 0]);
      expect(written.tailLamp, JSON.stringify(weather)).toEqual([0, 0, 0]);
    }
  });
});

describe('the street lamps’ lanterns — #3408', () => {
  it('marks the stylised lantern and nothing else of the street furniture, in both worlds’ fallback', () => {
    for (const belt of [new FurnitureBelt('stylised'), new FurnitureBelt('realistic', planks)]) {
      const lit = litVertices(belt.shapeOf('lamp-post'));
      // The lantern's box, every vertex of it: 0.3 × 0.14 × 0.5 m at 5.08 m, 1.2 m out over the pavement.
      expect(lit.length).toBeGreaterThanOrEqual(24);
      for (const vertex of lit) {
        expect(vertex.y).toBeGreaterThanOrEqual(5.08 - 1e-6);
        expect(vertex.y).toBeLessThanOrEqual(5.22 + 1e-6);
        expect(Math.abs(vertex.z - 1.2)).toBeLessThanOrEqual(0.25 + 1e-6);
        expect(Math.abs(vertex.x)).toBeLessThanOrEqual(0.15 + 1e-6);
      }
      // The bollard's cream band is the lantern's colour and is not lit; nor are the bench and the bin.
      for (const kind of ['bollard', 'bench', 'bin'] as const) {
        expect(litVertices(belt.shapeOf(kind)), kind).toEqual([]);
      }
      belt.dispose();
    }
  });

  it('marks the realistic lamp’s lantern by its band, and its post, its roof and the litter not at all', () => {
    const belt = new FurnitureBelt('realistic', planks, lamp, { bag, tyre });
    const shape = belt.shapeOf('lamp-post');
    const lit = litVertices(shape);
    let top = -Infinity;
    for (let at = 1; at < lamp.position.length; at += 3) {
      top = Math.max(top, lamp.position[at] as number);
    }
    // The committed lamp is 3.8 m to its finial.
    expect(top).toBeGreaterThan(3.7);
    expect(top).toBeLessThan(3.9);
    // A lantern, not a stray vertex or two: read off the file, its widening glass.
    expect(lit.length).toBeGreaterThan(20);
    for (const vertex of lit) {
      expect(vertex.y).toBeGreaterThanOrEqual(top - LANTERN_BAND_FROM_TOP_METRES.low);
      expect(vertex.y).toBeLessThanOrEqual(top - LANTERN_BAND_FROM_TOP_METRES.high);
    }
    // The lantern is wider than the post below it: the band holds the glass, not the column.
    expect(Math.max(...lit.map((vertex) => Math.hypot(vertex.x, vertex.z)))).toBeGreaterThan(0.15);
    // Everything below the band and above it is dark: the post, the ladder bar, the roof, the finial.
    const all = shape.getAttribute('position');
    const marks = shape.getAttribute(DUSK_LIT_ATTRIBUTE);
    let dark = 0;
    for (let at = 0; at < all.count; at += 1) {
      if (marks.getX(at) === 0) dark += 1;
    }
    expect(dark).toBeGreaterThan(lit.length);
    const litter = belt.litterShapeOf('bag');
    const flat = belt.litterShapeOf('tyre');
    if (litter === undefined || flat === undefined) throw new Error('no litter');
    expect(litVertices(litter)).toEqual([]);
    expect(litVertices(flat)).toEqual([]);
    belt.dispose();
  });

  it('carries the marks into the merged street, where the lamps in reach are', () => {
    const farmland = northRoute(6_000, () => 40);
    const streets = streetsAt(
      farmland,
      corridorOrigin(farmland),
      scatterSeed(farmland),
      0,
      farmland.totalDistance,
    );
    const first = (streets[0] as VillageStreet).furniture[0];
    if (first === undefined) throw new Error('no furniture');
    const near = { x: first.x, z: first.z };
    for (const belt of [
      new FurnitureBelt('stylised'),
      new FurnitureBelt('realistic', planks, lamp),
    ]) {
      belt.update(streets, near);
      const lamps = streets
        .flatMap((street) => street.furniture)
        .filter(
          (item) =>
            item.kind === 'lamp-post' &&
            Math.hypot(item.x - near.x, item.z - near.z) <= FURNITURE_DRAW_METRES,
        ).length;
      expect(lamps).toBeGreaterThan(1);
      const one = litVertices(belt.shapeOf('lamp-post')).length;
      expect(litVertices(belt.meshOf('painted').geometry)).toHaveLength(lamps * one);
      // The planks are lit nowhere, and carry the mark so the bench reads nought.
      expect(litVertices(belt.meshOf('planks').geometry)).toEqual([]);
      belt.dispose();
    }
  });

  it('draws what a built-in route sets out by itself, on no street, and lights its lamps — #4645', () => {
    const belt = new FurnitureBelt('realistic', planks, lamp);
    const near = { x: 0, z: 0 };
    const lampAt = (z: number) => ({ kind: 'lamp-post' as const, x: 5, y: 0, z, rotation: 0 });
    const lit = () => litVertices(belt.meshOf('painted').geometry).length;
    belt.update([], near, [lampAt(10), lampAt(50), lampAt(FURNITURE_DRAW_METRES + 10)]);
    const one = litVertices(belt.shapeOf('lamp-post')).length;
    expect(one).toBeGreaterThan(0);
    expect(lit()).toBe(2 * one);
    belt.dispose();
  });

  it('adds the lamp’s light in every material the street furniture wears, through the one uniform the view writes', () => {
    const stylised = new FurnitureBelt('stylised');
    const realistic = new FurnitureBelt('realistic', planks, lamp);
    const uniforms: { value: unknown }[] = [];
    for (const shading of ['lit', 'flat'] as const) {
      stylised.setShading(shading);
      uniforms.push(expectGlows(stylised.meshOf('painted').material, 'oylLampGlow'));
      uniforms.push(expectGlows(stylised.meshOf('planks').material, 'oylLampGlow'));
    }
    uniforms.push(expectGlows(realistic.meshOf('painted').material, 'oylLampGlow'));
    // One object, so what the view writes is what every one of them reads.
    for (const uniform of uniforms) expect(uniform).toBe(uniforms[0]);
    applyDuskGlows(DUSK);
    expect((uniforms[0]?.value as { toArray(): number[] }).toArray()).toEqual([...DUSK_LAMP_GLOW]);
    applyDuskGlows(undefined);
    expect((uniforms[0]?.value as { toArray(): number[] }).toArray()).toEqual([0, 0, 0]);
    stylised.dispose();
    realistic.dispose();
  });
});

describe('a rear light on each bicycle — #3408', () => {
  const saddle = RIDER_BICYCLE_PARTS.find((part) => part.name === 'saddle') as RiderPart;
  const back = saddle.z - (saddle.solid.shape === 'box' ? saddle.solid.depth : Number.NaN) / 2;

  it('is one face that looks behind, high on the bicycle, and nothing else, whichever draws it', async () => {
    expect(saddle.tailLamp).toBe(true);
    expect(RIDER_BICYCLE_PARTS.filter((part) => part.tailLamp === true)).toEqual([saddle]);
    const { shapes } = await committedBicycle(renderer);
    const belt = new RiderBelt();
    belt.setWorld('realistic', shapes.far);
    const [stylised] = [litVertices(belt.shapes.stylised.bicycle)];
    // A face: four corners or two triangles' six.
    expect(stylised.length).toBeGreaterThanOrEqual(4);
    for (const vertex of stylised) {
      expect(vertex.z).toBeCloseTo(back, 6);
      expect(vertex.normalZ).toBeLessThan(-0.5);
      expect(Math.abs(vertex.y - saddle.y)).toBeLessThan(0.02);
    }
    // #5037: the road bike's is a lamp on its seat post, and from as far as a
    // stand-in is, its saddle's own back.
    for (const [name, geometry] of [
      ['near', shapes.near.parts],
      ['mid', shapes.mid.parts],
      ['stand-in', belt.shapes.realistic.bicycle],
    ] as const) {
      const lit = litVertices(geometry);
      expect(lit.length, name).toBeGreaterThanOrEqual(3);
      for (const vertex of lit) {
        expect(vertex.normalZ, name).toBeLessThan(0);
        expect(Math.abs(vertex.x), name).toBeLessThan(0.08);
        expect(vertex.y, name).toBeGreaterThan(0.8);
        expect(vertex.z, name).toBeLessThan(-0.25);
      }
    }
    // Nothing else a rider is drawn with is lit.
    for (const geometry of [
      belt.shapes.stylised.male,
      belt.shapes.stylised.female,
      belt.shapes.stylised.cranks,
      belt.shapes.realistic.male,
      belt.shapes.realistic.female,
      belt.shapes.realistic.cranks,
      belt.meshes.limbs.geometry,
    ]) {
      expect(litVertices(geometry)).toEqual([]);
    }
    belt.dispose();
  });

  it('adds the rear light’s red in every material a bicycle wears, through the one uniform the view writes', async () => {
    const belt = new RiderBelt();
    const uniforms: { value: unknown }[] = [];
    for (const shading of ['lit', 'flat'] as const) {
      belt.setShading(shading);
      uniforms.push(expectGlows(belt.material, 'oylTailLampGlow'));
    }
    belt.setShading('lit');
    belt.setWorld('realistic');
    uniforms.push(expectGlows(belt.material, 'oylTailLampGlow'));
    const realistic = realisticBicycleMeshes(await committedBicycle(renderer), 1);
    uniforms.push(expectGlows(realistic.near.parts.material, 'oylTailLampGlow'));
    for (const uniform of uniforms) expect(uniform).toBe(uniforms[0]);
    applyDuskGlows(DUSK);
    expect((uniforms[0]?.value as { toArray(): number[] }).toArray()).toEqual([
      ...DUSK_TAIL_LAMP_GLOW,
    ]);
    applyDuskGlows(undefined);
    expect((uniforms[0]?.value as { toArray(): number[] }).toArray()).toEqual([0, 0, 0]);
    belt.dispose();
  });
});
