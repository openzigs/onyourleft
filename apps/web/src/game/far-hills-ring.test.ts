// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The far hills on the ring — #4643: `three-renderer.ts` §`HorizonRing`
 * wearing `far-hills.ts`' land. Read back off the mesh a view draws.
 */

import { describe, expect, it } from 'vitest';

import { HILLS_MIST_GLSL, hillColours, hillsHaze } from './far-hills';
import { landClassMask } from './land-class';
import { HORIZON_SEGMENTS, horizonRelief } from './landform';
import { mixedTownFixture } from './footprint-fixtures-testing';
import { HorizonRing, type FarHillsLook } from './three-renderer';
import { worldStyle } from './world';

const town = mixedTownFixture();
const world = worldStyle(town.profile);
const pose = {
  x: 0,
  y: 12,
  z: 900,
  headingX: 0,
  headingZ: 1,
  eyeRoadY: 12,
  targetRoadY: 12,
  targetAheadMetres: 30,
};
const relief = horizonRelief(town.profile, town.origin, 7, landClassMask(town.corridor), pose);
const HORIZON = { r: 0.21, g: 0.23, b: 0.27 };
const light: FarHillsLook = {
  colours: hillColours([0.1, 0.2, 0.05], [0.1, 0.2, 0.05], 0, { bare: 0, turned: 0 }, 0),
  eye: 14,
  treeLine: 700,
  sun: { x: 0.3, z: -0.4 },
  fog: 0.003,
  valley: 1,
};

/** A mesh, and its one material, as much of them as is read here: the seam admits one importer of three. */
type Mesh = HorizonRing['mesh'];
type Material = Exclude<Mesh['material'], readonly unknown[]>;

const materialOf = (mesh: Mesh | undefined): Material => mesh?.material as Material;
const wearing = (mesh: Mesh | undefined): string => materialOf(mesh).customProgramCacheKey();

/** Something to put meshes in: any object of three's holds others. */
const sceneOf = () => new HorizonRing().mesh as unknown as Parameters<HorizonRing['addTo']>[0];

function drawn(land?: FarHillsLook, ring = new HorizonRing()): HorizonRing {
  ring.update(relief, world, pose, HORIZON, 5, 0.8, undefined, world.groundColour, land);
  return ring;
}

describe('the ring drawn as land — #4643', () => {
  it('is still one mesh drawn, and the same triangles', () => {
    const scene = sceneOf();
    const plain = new HorizonRing();
    plain.addTo(scene);
    const before = scene.children.filter((child) => child.visible).length;
    drawn(light, plain);
    const shown = scene.children.filter((child) => child.visible);
    expect(shown).toHaveLength(before);
    expect(plain.mesh.geometry.getIndex()?.count).toBe(HORIZON_SEGMENTS * 12);
  });

  it('paints and compiles nothing for the stylised world, which never asks', () => {
    const scene = sceneOf();
    const ring = new HorizonRing();
    ring.addTo(scene);
    drawn(undefined, ring);
    expect(ring.spare).toBeUndefined();
    expect(scene.children).toHaveLength(1);
    expect(wearing(ring.mesh)).not.toBe('oyl-far-hills');
  });

  it('holds both programs in the scene from the first realistic frame, so no rung builds one mid-ride', () => {
    const scene = sceneOf();
    const ring = new HorizonRing();
    ring.addTo(scene);
    // The realistic ladder's last rung asks for them ready and draws the plain ridge.
    ring.readyLand();
    drawn(undefined, ring);
    const programs = (): string[] => scene.children.map((child) => wearing(child as Mesh));
    const ready = programs();
    expect(new Set(ready).size).toBe(2);
    expect(ready).toContain('oyl-far-hills');
    expect(wearing(ring.mesh)).not.toBe('oyl-far-hills');
    expect(ring.spare?.visible).toBe(false);
    // And a step up to a rung that draws the land swaps the two.
    drawn(light, ring);
    expect(wearing(ring.mesh)).toBe('oyl-far-hills');
    expect(new Set(programs())).toEqual(new Set(ready));
    // Asked again, it makes nothing.
    ring.readyLand();
    expect(scene.children).toHaveLength(2);
  });

  it('is blended in the opaque list, and leaves the canvas’s own alpha alone', () => {
    const material = materialOf(drawn(light).mesh);
    // `transparent` would draw the hills over the water in front of them.
    expect(material.transparent).toBe(false);
    expect(material.depthWrite).toBe(false);
    expect((material as { fog?: boolean }).fog).toBe(false);
  });

  it('carries the foot’s colour up all three rows, and the crest’s height and the land of its own direction', () => {
    const { geometry } = drawn(light).mesh;
    const colour = geometry.getAttribute('color');
    const position = geometry.getAttribute('position');
    const foot = geometry.getAttribute('oylHillFoot');
    const land = geometry.getAttribute('oylHillLand');
    const round = geometry.getAttribute('oylHillAt');
    for (let segment = 0; segment <= HORIZON_SEGMENTS; segment += 1) {
      const from = segment % HORIZON_SEGMENTS;
      for (let row = 0; row < 3; row += 1) {
        const vertex = segment * 3 + row;
        expect(foot.getX(vertex)).toBe(colour.getX(segment * 3));
        expect(foot.getZ(vertex)).toBe(colour.getZ(segment * 3));
        expect(land.getX(vertex)).toBe(relief.land.woods[from]);
        expect(land.getY(vertex)).toBe(relief.land.fields[from]);
        expect(land.getZ(vertex)).toBe(relief.sea[from]);
        expect(land.getW(vertex)).toBe(position.getY(segment * 3 + 2));
        expect(round.getX(vertex)).toBeCloseTo(segment / HORIZON_SEGMENTS, 6);
      }
    }
  });

  it('hands the frame’s fog to the shader, as the haze of its nearest and its far ridge', () => {
    const haze = (fog: number): { x: number; y: number } => {
      const ring = drawn({ ...light, fog });
      const shader = {
        uniforms: {} as Record<string, { value: { x: number; y: number } }>,
        vertexShader: '#include <common>\n#include <begin_vertex>',
        fragmentShader:
          '#include <common>\n#include <color_fragment>\n#include <colorspace_fragment>',
      };
      const compile = materialOf(ring.mesh) as unknown as {
        onBeforeCompile: (shader: unknown, renderer: unknown) => void;
      };
      compile.onBeforeCompile(shader, undefined);
      expect(shader.fragmentShader).toContain(HILLS_MIST_GLSL);
      return shader.uniforms['oylHillHaze']?.value ?? { x: Number.NaN, y: Number.NaN };
    };
    for (const fog of [0.003, 0.008]) {
      const { near, far } = hillsHaze(fog, light.valley, 0.8);
      expect(haze(fog).x).toBeCloseTo(near, 9);
      expect(haze(fog).y).toBeCloseTo(far, 9);
    }
  });
});
