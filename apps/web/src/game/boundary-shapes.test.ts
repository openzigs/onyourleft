// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * #4774, from #4778's review: how far below its point every wall, hedge and
 * fence either world draws reaches, at each end, measured on the shapes that
 * are shipped — the chain-link fence's committed model and the noise barrier
 * included, which a belt built with no models never holds.
 *
 * A piece runs along the line between the ground under its two ends, with its
 * middle at most `settlements.ts` §`BOUNDARY_FOOT_METRES` above the ground
 * there (`landform.ts` §`runAlong`). So no part of it is in the air only if
 * every shape reaches at least that far below its point: this file is what
 * says so. `boundary-ends.test.ts` holds where a piece stands.
 */

import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { REALISTIC_CHAIN_LINK } from './realistic-assets';
import { chainLinkFacts } from './realistic-bytes-testing';
import { BOUNDARY_FOOT_METRES, BOUNDARY_PIECE_METRES } from './settlements';
import {
  CHAIN_LINK_PART_ATTRIBUTE,
  CHAIN_LINK_SINK_METRES,
  HEDGE_PART_ATTRIBUTE,
  RealisticStructureBelts,
  realisticStructureSurfaces,
  ScatterBelt,
} from './three-renderer';

const SHIPPED = fileURLToPath(new URL('../../public/realistic/', import.meta.url));

/** A texture three would have loaded: the fields a material and a release read. */
function aTexture(): never {
  return { image: { width: 512, height: 512 }, dispose: () => undefined } as never;
}

/** One shape a piece is drawn as: the lowest it reaches within a quarter of its length of each end. */
interface Foot {
  readonly shape: string;
  readonly back: number;
  readonly front: number;
}

/**
 * Which shape each part of a mesh is, by the mark its vertices carry: the
 * fence's fold (`three-renderer.ts` §`chainLinkFenceGeometry`, a field fence,
 * then the chain-link's frame and its wire; §`builtFenceGeometry`, the timber
 * fence, then the noise barrier) and the hedge's (§`clippedHedgeFoldedGeometry`).
 */
const SHAPES = {
  wall: [['wall']],
  hedge: [['field hedge', 'clipped hedge']],
  fence: [
    ['field fence', 'chain-link', 'chain-link'],
    ['timber fence', 'noise barrier'],
  ],
} as const;

type Boundary = keyof typeof SHAPES;

/** The feet of every shape `meshes` hold, each mesh a variant of `kind`, in `world`. */
function feetOf(
  kind: Boundary,
  world: string,
  meshes: readonly { readonly geometry: RealisticGeometry }[],
): Foot[] {
  const feet = new Map<string, { back: number; front: number }>();
  for (const [variant, mesh] of meshes.entries()) {
    const position = mesh.geometry.getAttribute('position');
    if (position === undefined) throw new Error(`${kind}: a shape with no vertices`);
    const part =
      mesh.geometry.getAttribute(CHAIN_LINK_PART_ATTRIBUTE) ??
      mesh.geometry.getAttribute(HEDGE_PART_ATTRIBUTE);
    const names: readonly string[] = SHAPES[kind][variant] ?? [];
    for (let vertex = 0; vertex < position.count; vertex += 1) {
      const name = names[part === undefined ? 0 : part.getX(vertex)];
      if (name === undefined) throw new Error(`${kind}: a part with no name`);
      const z = position.getZ(vertex);
      // Within a quarter of its length of an end: a fence's end post is 0.1 m in from it.
      if (Math.abs(z) < BOUNDARY_PIECE_METRES / 4) continue;
      const shape = `${world} ${name}`;
      const foot = feet.get(shape) ?? { back: Infinity, front: Infinity };
      if (z < 0) foot.back = Math.min(foot.back, position.getY(vertex));
      else foot.front = Math.min(foot.front, position.getY(vertex));
      feet.set(shape, foot);
    }
  }
  return [...feet].map(([shape, foot]) => ({ shape, ...foot }));
}

/** What {@link feetOf} reads of a geometry. */
interface RealisticGeometry {
  getAttribute(name: string):
    | {
        readonly count: number;
        getX(at: number): number;
        getY(at: number): number;
        getZ(at: number): number;
      }
    | undefined;
}

/** Every shape of `kind`, in the realistic world with its shipped chain-link and in the stylised. */
function everyFoot(kind: Boundary): Foot[] {
  const chainLink = {
    geometry: chainLinkFacts(join(SHIPPED, REALISTIC_CHAIN_LINK.model)),
    wire: aTexture(),
  };
  const belts = new RealisticStructureBelts(new Map(), chainLink);
  const stylised = new ScatterBelt();
  const feet = [
    ...realisticStructureSurfaces(kind).flatMap((surface) =>
      feetOf(kind, 'realistic', belts.beltOf(surface)?.meshesOf(kind) ?? []),
    ),
    ...feetOf(kind, 'stylised', stylised.meshesOf(kind).slice(0, 1)),
  ];
  belts.dispose();
  stylised.dispose();
  return feet;
}

describe('every wall, hedge and fence reaches below its point at both ends — #4774', () => {
  it.each([
    ['wall', ['realistic wall', 'stylised wall']],
    ['hedge', ['realistic field hedge', 'realistic clipped hedge', 'stylised field hedge']],
    [
      'fence',
      [
        'realistic field fence',
        'realistic chain-link',
        'realistic timber fence',
        'realistic noise barrier',
        'stylised field fence',
      ],
    ],
  ] as const)('a %s, in every shape either world draws it as', (kind, shapes) => {
    const feet = everyFoot(kind);
    // The control: each shipped shape was measured, the folded ones apart.
    expect(feet.map((foot) => foot.shape).sort()).toEqual([...shapes].sort());
    for (const foot of feet) {
      // Deeper than a piece's middle may stand above its ground.
      expect(foot.back, foot.shape).toBeLessThan(-BOUNDARY_FOOT_METRES);
      expect(foot.front, foot.shape).toBeLessThan(-BOUNDARY_FOOT_METRES);
    }
  });

  it('the chain-link fence least: its sink less the 8 mm its shipped frame starts above its origin', () => {
    const feet = [...everyFoot('wall'), ...everyFoot('hedge'), ...everyFoot('fence')];
    const least = feet.reduce((a, b) =>
      Math.max(a.back, a.front) > Math.max(b.back, b.front) ? a : b,
    );
    expect(least.shape).toBe('realistic chain-link');
    expect(least.back).toBeCloseTo(-CHAIN_LINK_SINK_METRES + 0.008, 3);
    expect(least.front).toBeCloseTo(-CHAIN_LINK_SINK_METRES + 0.008, 3);
    // And every other shape 0.4 m or more.
    for (const foot of feet) {
      if (foot === least) continue;
      expect(Math.max(foot.back, foot.front), foot.shape).toBeLessThanOrEqual(-0.4 + 1e-6);
    }
  });
});
