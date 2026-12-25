// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * #3320's clipped garden hedge: where it stands, the shape it is, and how the
 * realistic world draws it — inside the field hedge's own instanced mesh,
 * with no structure mesh added.
 *
 * Where it stands is read back through the path a frame takes: a synthetic
 * corridor (rectangles from arithmetic, no real place), its land mask, the
 * mapped town built from it, and `structuresAt`, which hands a frame its
 * structures.
 *
 * - **Right, 900–1 100 m**: a garden from 12 m back to 80 m.
 * - **Right, 1 300–1 500 m**: allotments, the same shape: the control.
 *
 * ⚠️ **No `three` is imported here**, for `three-seam.test.ts`: the shapes
 * are read through their own accessors.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { CAMERA_TARGET_AHEAD_METRES } from './camera';
import {
  CLIPPED_HEDGE_KINDS,
  clippedHedgedGrounds,
  clippedHedgePieces,
  timberFencedGrounds,
  timberFencePieces,
  type ChainLinkPiece,
  type ChainLinkRoute,
} from './chain-link';
import { footprintPlans, mappedTown } from './footprint-buildings';
import { landBeside, sceneryFixture } from './footprint-fixtures-testing';
import { GlslProgram } from './glsl-program-testing';
import { landClassMask } from './land-class';
import type { CameraPose } from './port';
import { REALISTIC_STRUCTURE_MESHES, REALISTIC_TRIANGLES } from './realistic-budget';
import { nearestOnDrawnRoad } from './road-grid';
import { northRoute } from './route-fixtures-testing';
import { scatterSeed, type ScatterItem } from './scatter';
import { boundaryFor } from './scenery-plan';
import {
  BOUNDARY_PIECE_METRES,
  FIELD_EDGE_LATERAL_METRES,
  STRUCTURE_FOOTPRINTS,
  structuresAt,
} from './settlements';
import { corridorOrigin } from './terrain';
import {
  CLIPPED_HEDGE_SECTION,
  clippedHedgeGeometry,
  drawsClippedHedge,
  HEDGE_FOLD_GLSL,
  HEDGE_PART_ATTRIBUTE,
  HEDGE_SHAPE_ATTRIBUTE,
  photographicGroundMaterial,
  RealisticStructureBelts,
  realisticStructureGeometry,
} from './three-renderer';
import { urbanClassMap } from './urban-class';
import type { WorldCorridor } from './world-data/corridor';

const profile = northRoute(3_000, () => 10);
const origin = corridorOrigin(profile);
const seed = scatterSeed(profile);
const land = (kind: string, from: number, to: number, near: number, far: number) =>
  landBeside(profile, origin, 'landuse', kind, from, to, near, far);

const corridor: WorldCorridor = {
  routeId: 'clipped-hedge',
  origin,
  covered: () => true,
  coveredBoxes: [{ minX: -1_000, maxX: 1_000, minZ: -500, maxZ: 3_500 }],
  landUse: [land('garden', 900, 1_100, 12, 80), land('allotments', 1_300, 1_500, 12, 80)],
  buildings: [],
  paths: [],
  streets: [],
};
const mask = landClassMask(corridor);
const route: ChainLinkRoute = {
  profile,
  origin,
  seed,
  land: mask,
  roadside: FIELD_EDGE_LATERAL_METRES,
  piece: BOUNDARY_PIECE_METRES,
  cityCentre: () => false,
};

/** Where a piece stands beside the road: its odometer and its signed lateral. */
function beside(item: Pick<ScatterItem, 'x' | 'z'>): {
  readonly along: number;
  readonly lateral: number;
} {
  const near = nearestOnDrawnRoad(profile, origin, item.x, item.z, 200);
  if (near === undefined) throw new Error('a piece off the road');
  return { along: near.along, lateral: near.lateral };
}

// three's own program for the material, with every include the layers before the hedge's splice at.
// Read as text from three's source, as `lot-realism.test.ts` does: the seam admits one importer of three.
const stage = (program: 'meshphysical' | 'meshbasic', which: 'vertex' | 'fragment'): string => {
  const source = readFileSync(
    fileURLToPath(
      new URL(
        `../../node_modules/three/src/renderers/shaders/ShaderLib/${program}.glsl.js`,
        import.meta.url,
      ),
    ),
    'utf8',
  );
  const found = new RegExp(`export const ${which} = /\\* glsl \\*/\`([\\s\\S]*?)\`;`).exec(source);
  if (found?.[1] === undefined) throw new Error(`three's ${program} has no ${which} stage`);
  return found[1];
};
const programOf = (type: string): { vertexShader: string; fragmentShader: string } => {
  const program = type === 'MeshBasicMaterial' ? 'meshbasic' : 'meshphysical';
  return { vertexShader: stage(program, 'vertex'), fragmentShader: stage(program, 'fragment') };
};

/** The uniforms the realistic ground's program is handed: the objects every ground shares. */
function groundUniforms(): Record<string, unknown> {
  type GroundTexture = Parameters<typeof photographicGroundMaterial>[0];
  const blank = (): GroundTexture => ({}) as GroundTexture;
  const pair = () => ({ colour: blank(), normal: blank() });
  const material = photographicGroundMaterial(
    blank(),
    blank(),
    { value: 90 },
    { value: 1 },
    { verge: pair(), rock: pair(), crag: pair(), treeLine: { value: 123 } },
  );
  const shader = {
    ...programOf('MeshStandardMaterial'),
    uniforms: {} as Record<string, unknown>,
    defines: {},
  };
  (material.onBeforeCompile as unknown as (s: typeof shader) => void)(shader);
  material.dispose();
  return shader.uniforms;
}

describe('where a clipped hedge stands — #3320', () => {
  it('is what the plan gives a mapped garden, and a garden only', () => {
    expect(boundaryFor('garden')).toBe('clipped-hedge');
    expect([...CLIPPED_HEDGE_KINDS]).toEqual(['garden']);
    expect(clippedHedgedGrounds(corridor.landUse).map((ground) => ground.kind)).toEqual(['garden']);
  });

  it('stands along the garden’s outline within sight of the road, each piece a clipped hedge', () => {
    const pieces: readonly ChainLinkPiece[] = clippedHedgePieces(
      clippedHedgedGrounds(corridor.landUse),
      route,
    );
    expect(pieces.length).toBeGreaterThan(25);
    for (const piece of pieces) {
      const { along, lateral } = beside(piece.item);
      expect(along).toBeGreaterThan(890);
      expect(along).toBeLessThan(1_110);
      expect(lateral).toBeGreaterThan(11);
      expect(piece.item.kind).toBe('hedge');
      expect(piece.item.clipped).toBe(true);
      expect(piece.item.variant).toBe(0);
      expect(piece.item.boundary).toBeUndefined();
      expect(piece.item.chainLink).toBeUndefined();
    }
    // Its frontage, the edge nearest the road, is hedged end to end.
    const frontage = pieces.filter((piece) => Math.abs(beside(piece.item).lateral - 12) < 0.01);
    expect(frontage).toHaveLength(Math.round(200 / BOUNDARY_PIECE_METRES));
  });

  it('CONTROL: allotments keep their timber fence, and no garden is boarded', () => {
    expect(timberFencedGrounds(corridor.landUse).map((ground) => ground.kind)).toEqual([
      'allotments',
    ]);
    for (const piece of timberFencePieces(timberFencedGrounds(corridor.landUse), route)) {
      expect(beside(piece.item).along).toBeGreaterThan(1_290);
      expect(piece.item.kind).toBe('fence');
      expect(piece.item.clipped).toBeUndefined();
    }
  });

  it('reaches a frame among its structures, out of the boundaries’ budget', () => {
    const urban = urbanClassMap(corridor, mask, profile);
    const { plans } = footprintPlans(corridor, mask, profile, origin, undefined, urban);
    const items = structuresAt(
      profile,
      origin,
      seed,
      800,
      1_600,
      { maxItems: 1_000, riderMetres: 1_000 },
      [],
      mask,
      mappedTown(corridor, plans, urban),
    );
    const clipped = items.filter((item) => item.clipped === true);
    expect(clipped.length).toBeGreaterThan(25);
    for (const item of clipped) {
      expect(item.kind).toBe('hedge');
      const { along } = beside(item);
      expect(along).toBeGreaterThan(890);
      expect(along).toBeLessThan(1_110);
    }
    // And none stands by the allotments, whose boards do.
    const timber = items.filter((item) => item.boundary === 'timber-fence');
    expect(timber.length).toBeGreaterThan(25);
    for (const item of timber) expect(beside(item).along).toBeGreaterThan(1_290);
  });

  it('stands on the owner’s scenery page, `?town=scenery`', () => {
    const fixture = sceneryFixture();
    const fixtureMask = landClassMask(fixture.corridor);
    const fixtureUrban = urbanClassMap(fixture.corridor, fixtureMask, fixture.profile);
    const town = mappedTown(
      fixture.corridor,
      footprintPlans(
        fixture.corridor,
        fixtureMask,
        fixture.profile,
        fixture.origin,
        undefined,
        fixtureUrban,
      ).plans,
      fixtureUrban,
    );
    const placed = town.chainLinkAt?.(
      fixture.profile,
      fixture.origin,
      scatterSeed(fixture.profile),
      fixtureMask,
    );
    expect(placed?.filter((piece) => piece.item.clipped === true).length).toBeGreaterThan(10);
  });
});

interface Readable {
  readonly count: number;
  getX(index: number): number;
  getY(index: number): number;
  getZ(index: number): number;
}

type Point = readonly [x: number, y: number, z: number];

function pointsOf(geometry: { getAttribute(name: string): unknown }): Point[] {
  const position = geometry.getAttribute('position') as Readable;
  const points: Point[] = [];
  for (let at = 0; at < position.count; at += 1) {
    points.push([position.getX(at), position.getY(at), position.getZ(at)]);
  }
  return points;
}

describe('the clipped hedge’s shape — #3320', () => {
  const half = BOUNDARY_PIECE_METRES / 2;

  it('is square and level: one top height, square ends, flat battered sides', () => {
    const geometry = clippedHedgeGeometry();
    const points = pointsOf(geometry);
    expect((geometry.index?.count ?? 0) / 3).toBe(18);
    // Its ends are square: every point is at one end or the other.
    for (const [, , z] of points) expect(Math.abs(z)).toBeCloseTo(half, 6);
    // Its top is level: above the shoulders, one height, the same at both ends.
    const tops = points.filter(([, y]) => y > CLIPPED_HEDGE_SECTION.top - 0.01);
    expect(tops).toHaveLength(4);
    for (const [, y] of tops) expect(y).toBeCloseTo(CLIPPED_HEDGE_SECTION.top, 6);
    // Non-vacuity: as wide as a hedge, and battered — narrower at the top.
    const widthAt = (where: (y: number) => boolean): number =>
      Math.max(...points.filter(([, y]) => where(y)).map(([x]) => Math.abs(x)));
    expect(widthAt((y) => y < 0)).toBeCloseTo(CLIPPED_HEDGE_SECTION.footHalfWidth, 6);
    expect(widthAt((y) => y > 1)).toBeLessThan(CLIPPED_HEDGE_SECTION.footHalfWidth);
    geometry.dispose();
  });

  it('stands inside the field hedge’s box, so every clearance read off it holds', () => {
    const geometry = clippedHedgeGeometry();
    const footprint = STRUCTURE_FOOTPRINTS.hedge;
    for (const [x, y, z] of pointsOf(geometry)) {
      expect(Math.abs(x)).toBeLessThanOrEqual(footprint.x + 1e-6);
      expect(z).toBeGreaterThanOrEqual(footprint.back - 1e-6);
      expect(z).toBeLessThanOrEqual(footprint.front + 1e-6);
      expect(y).toBeLessThanOrEqual(1.3 + 1e-6);
      expect(y).toBeGreaterThanOrEqual(-0.5 - 1e-6);
    }
    geometry.dispose();
  });

  it('faces every triangle outward', () => {
    const geometry = clippedHedgeGeometry();
    const points = pointsOf(geometry);
    const index = geometry.index;
    if (index === null) throw new Error('an indexed shape');
    for (let t = 0; t < index.count; t += 3) {
      const [a, b, c] = [index.getX(t), index.getX(t + 1), index.getX(t + 2)].map(
        (i) => points[i] as Point,
      ) as [Point, Point, Point];
      const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]] as const;
      const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]] as const;
      const n = [
        u[1] * v[2] - u[2] * v[1],
        u[2] * v[0] - u[0] * v[2],
        u[0] * v[1] - u[1] * v[0],
      ] as const;
      const centroid = [
        (a[0] + b[0] + c[0]) / 3,
        (a[1] + b[1] + c[1]) / 3,
        (a[2] + b[2] + c[2]) / 3,
      ] as const;
      // Out from a point inside it: on its line, half a metre up.
      const out = n[0] * centroid[0] + n[1] * (centroid[1] - 0.5) + n[2] * centroid[2];
      expect(out).toBeGreaterThan(0);
    }
    geometry.dispose();
  });
});

describe('the clipped hedge drawn in the field hedge’s ONE mesh — #3320', () => {
  const POSE: CameraPose = {
    x: 0,
    y: 0,
    z: 0,
    headingX: 0,
    headingZ: 1,
    eyeRoadY: 0,
    targetRoadY: 0,
    targetAheadMetres: CAMERA_TARGET_AHEAD_METRES,
  };
  const hedge = (z: number, clipped: boolean): ScatterItem => ({
    kind: 'hedge',
    x: 8,
    y: 0,
    z,
    rotation: 0,
    scale: 1,
    variant: 0,
    ...(clipped ? { clipped: true as const } : {}),
  });

  it('carries both hedges in one shape, each instance told which it is', () => {
    const belts = new RealisticStructureBelts(new Map());
    const meshes = belts.beltOf('hedge')?.meshesOf('hedge') ?? [];
    // One mesh: no structure mesh is added for it.
    expect(meshes).toHaveLength(1);
    belts.update([hedge(20, false), hedge(30, true), hedge(40, false)], POSE);
    const mesh = meshes[0] as (typeof meshes)[number];
    expect(mesh.count).toBe(3);
    const shapes = mesh.geometry.getAttribute(HEDGE_SHAPE_ATTRIBUTE);
    expect([shapes.getX(0), shapes.getX(1), shapes.getX(2)]).toEqual([0, 1, 0]);
    expect(drawsClippedHedge(mesh.material as never)).toBe(true);
    // The clipped hedge's every vertex is in it, after the field hedge's.
    const field = realisticStructureGeometry('hedge', 'hedge');
    if (field === undefined) throw new Error('a realistic hedge');
    const parts = Array.from(
      mesh.geometry.getAttribute(HEDGE_PART_ATTRIBUTE).array as Float32Array,
    );
    expect(parts.filter((part) => part === 0)).toHaveLength(field.getAttribute('position').count);
    expect(parts.filter((part) => part === 1)).toHaveLength(18 * 3);
    expect(parts.indexOf(1)).toBe(field.getAttribute('position').count);
    // Both together under a structure's ceiling.
    expect(mesh.geometry.getAttribute('position').count / 3).toBeLessThanOrEqual(
      REALISTIC_TRIANGLES.structure,
    );
    field.dispose();
    // It shades as every belt does, with its own pair.
    belts.beltOf('hedge')?.setShading('flat');
    expect(drawsClippedHedge(mesh.material as never)).toBe(true);
    belts.dispose();
  });

  it('adds no structure mesh: the belts build what the owner ruled on', () => {
    const belts = new RealisticStructureBelts(new Map());
    let meshes = 0;
    for (const surface of ['brick', 'hedge', 'planks', 'stone'] as const) {
      meshes += belts.beltOf(surface)?.meshesOf('hedge').length ?? 0;
    }
    expect(meshes).toBe(1);
    expect(REALISTIC_STRUCTURE_MESHES).toBe(36);
    belts.dispose();
  });

  it('gives the hedge’s pair a program of its own, so the fold is compiled in', () => {
    const belts = new RealisticStructureBelts(new Map());
    const mesh = belts.beltOf('hedge')?.meshesOf('hedge')[0];
    if (mesh === undefined) throw new Error('a realistic hedge');
    const key = (): string =>
      (mesh.material as unknown as { customProgramCacheKey(): string }).customProgramCacheKey();
    expect(key()).toContain('oyl-clipped-hedge');
    belts.beltOf('hedge')?.setShading('flat');
    expect(key()).toContain('oyl-clipped-hedge');
    // CONTROL: the planks' fence material is not taught it.
    const fence = belts.beltOf('planks')?.meshesOf('fence')[0];
    expect(drawsClippedHedge(fence?.material as never)).toBe(false);
    belts.dispose();
  });

  it('splices both attributes and the fold into the program of both materials', () => {
    const belts = new RealisticStructureBelts(new Map());
    const belt = belts.beltOf('hedge');
    if (belt === undefined) throw new Error('a realistic hedge');
    for (const shading of ['lit', 'flat'] as const) {
      belt.setShading(shading);
      const material = belt.meshesOf('hedge')[0]?.material as unknown as {
        onBeforeCompile(shader: unknown, renderer: unknown): void;
      };
      const type = (material as unknown as { type: string }).type;
      const program = programOf(type);
      const shader = {
        uniforms: {},
        vertexShader: program.vertexShader,
        fragmentShader: program.fragmentShader,
      };
      material.onBeforeCompile(shader, undefined);
      expect(shader.vertexShader).toContain(
        `#include <common>\nattribute float ${HEDGE_PART_ATTRIBUTE};\nattribute float ${HEDGE_SHAPE_ATTRIBUTE};`,
      );
      expect(shader.vertexShader).toContain(`#include <begin_vertex>\n${HEDGE_FOLD_GLSL}`);
    }
    belts.dispose();
  });

  it('lays snow on the lit hedge’s top by the ground where it stands, and the roofs’ where that is not in patches — #4837', () => {
    const belts = new RealisticStructureBelts(new Map());
    const material = belts.beltOf('hedge')?.meshesOf('hedge')[0]?.material as unknown as {
      onBeforeCompile(shader: unknown, renderer: unknown): void;
      customProgramCacheKey(): string;
    };
    const shader = {
      uniforms: {} as Record<string, unknown>,
      ...programOf('MeshStandardMaterial'),
    };
    material.onBeforeCompile(shader, undefined);
    expect(material.customProgramCacheKey()).toContain('oyl-hedge-snow');
    expect(shader.uniforms['oylRoofSnow']).toBeDefined();
    // The ground's own objects, so what a frame writes for the one is read by the other.
    const ground = groundUniforms();
    for (const name of ['oylSnowOver', 'oylSnowLine']) {
      expect(ground[name], name).toBeDefined();
      expect(shader.uniforms[name], name).toBe(ground[name]);
    }
    expect(shader.uniforms['oylSnowOver']).not.toBe(shader.uniforms['oylSnowLine']);
    // And the ground's own table: one picture, however many programs read it.
    const table = (ground['oylNoiseTable'] as { value: unknown } | undefined)?.value;
    expect(table).toBeTruthy();
    expect((shader.uniforms['oylNoiseTable'] as { value: unknown }).value).toBe(table);
    // Its place is the world's, of the hedge the instance is.
    expect(shader.vertexShader).toContain(
      `${HEDGE_FOLD_GLSL}\nvOylHedge = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xz;`,
    );
    const own = /float oylHedgeSnow\(float up, float even\) \{[\s\S]*?\n\}/.exec(
      shader.fragmentShader,
    )?.[0];
    if (own === undefined) throw new Error('the hedge has no snow of its own');
    // The ground at a place answers with the place and the line it was asked for.
    const program = new GlslProgram(
      `float oylSnowLyingAt(vec2 at, float line) { return at.x * 0.01 + at.y * 0.001 + line * 0.5; }
      float hedge(float up, float even, vec2 vOylHedge, float oylSnowOver, float oylSnowLine) {
        ${own.slice(own.indexOf('{') + 1)}`,
    );
    // Half a cover in a winter 0.8 deep: a roof carries 0.4, and here 0.8 of what lies.
    const lying = 7 * 0.01 + 30 * 0.001 + 0.4 * 0.5;
    expect(program.call('hedge', 1, 0.4, [7, 30], 1 / 0.5, 0.4)).toBeCloseTo(0.8 * lying, 9);
    expect(program.call('hedge', 0.52, 0.4, [7, 30], 1 / 0.5, 0.4)).toBeCloseTo(0.8 * lying, 9);
    expect(program.call('hedge', 1, 0.4, [7, 30], 0, 0.4)).toBe(0.4);
    // A side, on which no snow lies, does not ask what the ground has.
    expect(program.call('hedge', 0.49, 0.4, [7, 30], 1 / 0.5, 0.4)).toBe(0.4);
    belts.dispose();
  });

  it('folds away, in the vertex shader, the hedge an instance is not', () => {
    const program = new GlslProgram(
      `vec3 fold(float ${HEDGE_PART_ATTRIBUTE}, float ${HEDGE_SHAPE_ATTRIBUTE}, vec3 transformed) { ${HEDGE_FOLD_GLSL} return transformed; }`,
    );
    const at = [0.3, 0.8, -1.2];
    expect(program.call('fold', 0, 0, at)).toEqual(at);
    expect(program.call('fold', 1, 1, at)).toEqual(at);
    expect(program.call('fold', 1, 0, at)).toEqual([0, 0, 0]);
    expect(program.call('fold', 0, 1, at)).toEqual([0, 0, 0]);
  });
});
