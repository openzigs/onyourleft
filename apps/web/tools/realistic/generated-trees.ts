// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The realistic world's GENERATED trees: every number each is made from, and
 * the geometry those numbers make — #1283, under
 * [ADR 0049](../../../../docs/adr/0049-open-asset-sources-for-the-realistic-world.md) D-1.
 *
 * ## What is recorded, and why it is here
 *
 * ADR 0049 D-1 admits a tree EZ-Tree writes **when the generator's version,
 * the seed and every parameter are committed beside the script that runs it**.
 * This file is that record:
 *
 * - `sources.ts` §`PINNED_EZ_TREE` names the one release, as `PINNED_BLENDER`
 *   names Blender's; `ez-tree.ts` loads it and refuses any other;
 * - {@link GENERATED_SPECIES} is every parameter of each species, written out
 *   in full — none is left to the generator's defaults, so a later release
 *   that changed a default could not move a tree — with the bark and leaves it
 *   wears, which are ambientCG's or, since #1294, Poly Haven's (`sources.ts`
 *   §`SOURCES`; ADR 0049's amendment of 2026-10-12);
 * - {@link GENERATED_TREES} is each tree: its species, its seed, and the
 *   SHA-256 of the geometry those make at each level of detail.
 *
 * ## The geometry is held by its digest, on every machine that runs the tests
 *
 * {@link geometryDigest} is over the bytes handed to Blender — float32
 * positions, normals and coordinates, and the indices. `generated-trees.test.ts`
 * generates every tree at every level and compares, in CI as well as on the
 * machine that made the committed files, so ADR 0049's open question — is
 * EZ-Tree's output byte-stable across machines and Node versions — is answered
 * by a red test rather than by a sentence. What was measured is in that
 * file's header.
 *
 * ## Three levels, each made to its budget
 *
 * A scan is cut down: its million leaf triangles are thinned and its wood is
 * collapsed until it fits. A generated tree is asked for at the size wanted.
 *
 * - **full** — the species' own parameters.
 * - **middle** — the SAME tree, generated again from the same seed with fewer
 *   sides round each branch, its finest twigs left out, and one leaf card in
 *   every few kept and enlarged ({@link LevelPlan}). ⚠️ **Only numbers the
 *   generator's random stream does not read are changed**: the count of sides
 *   round a branch draws nothing from it, where the count of sections along
 *   one, the count of children and the count of leaves all do — so the middle
 *   level's trunk and limbs are the full level's, point for point, and the
 *   hand-over between them (`tree-levels.ts`) dithers one shape into itself.
 *   `generated-trees.test.ts` holds that.
 * - **impostor** — Blender's eight views of the full level, as a scan's are.
 *
 * The fir (#1294) is made the same way with one difference a reader should
 * not have to find: its middle level keeps the stem's wood and NONE of its
 * boughs', whose sprig cards then stand where the boughs were. A bough is
 * a few centimetres thick and behind its own needles from 20 m.
 *
 * ⚠️ **Nothing of EZ-Tree's own images is read** (ADR 0049 D-1: its README
 * does not say where they came from). The generator's module asks for them
 * when it is loaded; `ez-tree.ts` answers every such request with nothing, and
 * what this file takes from a generated tree is its numbers alone.
 *
 * Pure: no file, no network, and no import of the generator — {@link treeLevel}
 * is handed one that `ez-tree.ts` loaded.
 */

import { createHash } from 'node:crypto';

/** A number for each branch level, the trunk being level 0. */
export type PerLevel = readonly [number, number, number, number];

/**
 * Every parameter EZ-Tree 1.1.0's `TreeOptions` reads to make a tree's shape
 * (its `src/lib/options.js`), in the generator's own names and units. The
 * trellis is left off (`trellis.enabled: false`), and the bark's and leaves'
 * `type`, `tint` and `textured` are not here because they only choose the
 * generator's own images, which are not taken.
 */
export interface TreeParameters {
  readonly type: 'deciduous' | 'evergreen';
  /** Branch recursion levels: 3 is a trunk, limbs, branches and twigs. */
  readonly levels: number;
  /** A child branch's angle from its parent, degrees; index 0 is unused. */
  readonly angle: PerLevel;
  /** Children per branch of each level; index 3 is unused. */
  readonly children: PerLevel;
  /** The growth force: its direction and strength. */
  readonly force: {
    readonly x: number;
    readonly y: number;
    readonly z: number;
    readonly strength: number;
  };
  readonly gnarliness: PerLevel;
  readonly length: PerLevel;
  /** A child's radius as a share of its parent's where it leaves it; index 0 is the trunk's own. */
  readonly radius: PerLevel;
  /** Sections along a branch of each level. ⚠️ The random stream reads this. */
  readonly sections: PerLevel;
  /** Sides round a branch of each level. The random stream does NOT read this. */
  readonly segments: PerLevel;
  /** Where along its parent a child may start; index 0 is unused. */
  readonly start: PerLevel;
  readonly taper: PerLevel;
  readonly twist: PerLevel;
  readonly leaves: {
    readonly billboard: 'single' | 'double';
    readonly angle: number;
    /** Leaf cards along each twig, beside the one at its tip. */
    readonly count: number;
    readonly start: number;
    readonly size: number;
    readonly sizeVariance: number;
  };
}

/** How one level of detail is made from a species' parameters. @see treeLevel */
export interface LevelPlan {
  /** Sides round a branch of each level, in place of the species' own. */
  readonly segments: PerLevel;
  /** The deepest branch level whose wood is kept: 3 keeps the twigs, 2 leaves them out. */
  readonly deepestWood: number;
  /** One leaf card in this many is kept, counted in the order they were generated. */
  readonly leafEvery: number;
  /** How much a kept card is enlarged about the point it grows from. */
  readonly leafGrowth: number;
}

/**
 * One rectangle of an atlas, holding one whole cutting — #1294. Poly Haven's
 * fir twig atlas is not a grid: its seven sprigs are of seven sizes, laid
 * where they fitted, so each is named by the rectangle it lies in.
 */
export interface AtlasRect {
  /** Its left and top edges, texels from the atlas's top left, at the size the lock pins. */
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  /** Which way the cutting's tip points in the atlas, degrees anticlockwise from up. */
  readonly turn: number;
}

/**
 * Where an atlas keeps its leaves: a regular grid of single leaves all
 * pointing one way (#1283's ambientCG atlases), or a list of rectangles, each
 * a whole sprig with its own turn (#1294's fir twigs).
 */
export type AtlasCells =
  | {
      /** The atlas's grid of leaves: columns and rows. */
      readonly grid: readonly [number, number];
      /** Which way a leaf's tip points in the atlas, degrees anticlockwise from up. */
      readonly atlasTurn: number;
    }
  | { readonly rects: readonly AtlasRect[] };

/** How many leaves an atlas holds: the most a {@link SprigLeaf.cell} may name, and one more. */
export function cellCount(cells: AtlasCells): number {
  return 'rects' in cells ? cells.rects.length : cells.grid[0] * cells.grid[1];
}

/** One placement of a scanned leaf on a species' leaf card. @see GeneratedSpecies.sprig */
export interface SprigLeaf {
  /**
   * Which leaf of the atlas: counted along a grid's rows from the top left, or
   * an index into its rectangles.
   */
  readonly cell: number;
  /** Where the leaf's stalk end goes on the card, as shares of its side, from the bottom left. */
  readonly at: readonly [number, number];
  /** Which way the leaf points, degrees anticlockwise from up the card. */
  readonly turn: number;
  /** The leaf's length, as a share of the card's side. */
  readonly length: number;
}

/**
 * One shoot of a sprig: leaves set alternately down its two sides at even
 * steps, and one at its tip. @see sprigLeaves
 */
export interface Shoot {
  /** Where it starts on the card, as shares of its side, from the bottom left. */
  readonly from: readonly [number, number];
  /** Which way it grows, degrees anticlockwise from up the card. */
  readonly heading: number;
  /** How long it is, as a share of the card's side. */
  readonly length: number;
  /** How many leaves stand along it, beside the one at its tip. */
  readonly leaves: number;
  /** How far a side leaf leans away from the shoot, degrees. */
  readonly splay: number;
  /** A leaf's length, as a share of the card's side. */
  readonly leafLength: number;
}

/**
 * The leaves of a sprig, from its shoots: along each, `leaves` of them at even
 * steps from a step in, leaning left then right, and one at the tip pointing
 * the shoot's own way. The atlas's leaves are taken in turn, `cells` of them,
 * so neighbours on a shoot are different scans. Pure arithmetic: the same
 * shoots are the same sprig.
 */
export function sprigLeaves(shoots: readonly Shoot[], cells: number): readonly SprigLeaf[] {
  const leaves: SprigLeaf[] = [];
  const round = (value: number): number => Math.round(value * 1e4) / 1e4;
  for (const shoot of shoots) {
    const heading = (shoot.heading * Math.PI) / 180;
    const at = (share: number): readonly [number, number] => [
      round(shoot.from[0] - Math.sin(heading) * shoot.length * share),
      round(shoot.from[1] + Math.cos(heading) * shoot.length * share),
    ];
    for (let leaf = 0; leaf < shoot.leaves; leaf += 1) {
      leaves.push({
        cell: leaves.length % cells,
        at: at((leaf + 1) / (shoot.leaves + 1)),
        turn: shoot.heading + (leaf % 2 === 0 ? shoot.splay : -shoot.splay),
        length: shoot.leafLength,
      });
    }
    leaves.push({
      cell: leaves.length % cells,
      at: at(1),
      turn: shoot.heading,
      length: shoot.leafLength,
    });
  }
  return leaves;
}

/** One species: its shape's parameters, what it wears, and how each level is made. */
export interface GeneratedSpecies {
  readonly id: string;
  /** The issue that adopted it (ADR 0049 D-11), as its files' records name it. */
  readonly adoptedBy: string;
  /** What the shape is meant to read as, for the record's words. */
  readonly words: string;
  readonly parameters: TreeParameters;
  /** Metres to one generator unit: what the generated numbers are multiplied by. */
  readonly metresPerUnit: number;
  /** The bark it wears (`sources.ts` §`SOURCES`), and how often it repeats. */
  readonly bark: {
    readonly source: string;
    /** Repeats round a branch and along one section of it. Whole numbers: a part closes on itself. */
    readonly repeat: readonly [number, number];
    /** The side of the shipped colour and normal maps, texels. */
    readonly pixels: number;
  };
  /**
   * The leaf card: a sprig drawn by `blender/process_generated_tree.py` from
   * the leaf atlas named — each of its leaves cut from the atlas by its own
   * opacity map, turned and laid where {@link SprigLeaf} says. The atlas is
   * ambientCG's or Poly Haven's; `sources.ts` §`generatedTreeMaps` knows which.
   */
  readonly sprig: AtlasCells & {
    readonly source: string;
    /**
     * What each of the atlas's colour channels is multiplied by. The leaves
     * were scanned flat under a lamp and are brighter and yellower than a
     * canopy standing in this world's light beside the scanned conifers; this
     * is the one number that is a judgement of the eye, and it is the owner's
     * to change.
     */
    readonly tone: readonly [number, number, number];
    readonly leaves: readonly SprigLeaf[];
    /** The side of the card's colour map, and of its normal map, texels. */
    readonly pixels: number;
    readonly normalPixels: number;
  };
  readonly middle: LevelPlan;
  /**
   * The impostor strip's frames, texels: each of the eight views of the colour
   * strip, and of the normal strip, which is rendered smaller — light varies
   * slowly across a crown, and the runtime reads both by one coordinate. The
   * frame's shape is the species': a spreading crown is as wide as it is tall.
   */
  readonly impostor: {
    readonly frame: readonly [number, number];
    readonly normalFrame: readonly [number, number];
  };
}

/** One generated tree: a species and a seed, and the geometry they make. */
export interface GeneratedTree {
  /** The files' stem: `<name>.glb`, `<name>-middle.glb`, `<name>-impostor.ktx2`. */
  readonly name: string;
  readonly species: string;
  readonly seed: number;
  /** {@link geometryDigest} of each level, as committed. */
  readonly geometry: { readonly full: string; readonly middle: string };
  /**
   * The tree of the same species whose impostor draws this one far off —
   * #4640. A tree that names one has no impostor strip of its own: its run
   * renders none ({@link runNumbers}) and no file of one is committed.
   *
   * ⚠️ **One picture a species, and not one a tree, because a picture is a
   * draw call**: the far band draws one instanced mesh a strip, and with a
   * strip a tree the village frame that is frozen at 46 calls
   * (`src/game/realistic-budget.ts` §`REALISTIC_VILLAGE_DRAW_CALLS`) drew 48.
   * So the first seed of each species is the picture of all three, each
   * drawn at its own height; `GENERATED_TREES`' header says what that costs.
   */
  readonly distantAs?: string;
}

/** The two levels this file makes; the impostor is Blender's picture of `full`. */
export type GeneratedLevel = 'full' | 'middle';

/** What a generated level is: two triangle lists, the wood's and the leaf cards'. */
export interface TreeGeometry {
  readonly bark: MeshPart;
  readonly leaves: MeshPart;
}

/** One indexed triangle list. */
export interface MeshPart {
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly uvs: Float32Array;
  readonly indices: Uint32Array;
}

/**
 * What {@link treeLevel} reads of a generator's tree — EZ-Tree 1.1.0's `Tree`,
 * `src/lib/tree.js`: its options, `generate()`, and the plain arrays
 * `generate()` fills before it builds any three.js geometry from them.
 */
export interface EzTree {
  readonly options: {
    seed: number;
    type: string;
    readonly bark: { textured: boolean };
    readonly branch: {
      levels: number;
      readonly angle: Record<number, number>;
      readonly children: Record<number, number>;
      readonly force: { readonly direction: { x: number; y: number; z: number }; strength: number };
      readonly gnarliness: Record<number, number>;
      readonly length: Record<number, number>;
      readonly radius: Record<number, number>;
      readonly sections: Record<number, number>;
      readonly segments: Record<number, number>;
      readonly start: Record<number, number>;
      readonly taper: Record<number, number>;
      readonly twist: Record<number, number>;
    };
    readonly leaves: {
      billboard: string;
      angle: number;
      count: number;
      start: number;
      size: number;
      sizeVariance: number;
    };
    readonly trellis: { enabled: boolean };
  };
  generate(): void;
  /** Called once a branch, after its vertices: `(indexOffset, branch)`. */
  generateBranchIndices(indexOffset: number, branch: { readonly level: number }): void;
  branches: {
    readonly verts: readonly number[];
    readonly normals: readonly number[];
    readonly uvs: readonly number[];
    readonly indices: readonly number[];
  };
  leaves: {
    readonly verts: readonly number[];
    readonly uvs: readonly number[];
    readonly indices: readonly number[];
  };
}

const OAK: GeneratedSpecies = {
  id: 'oak',
  adoptedBy: '#1283',
  words: 'a broad, spreading crown on a short, stout trunk',
  parameters: {
    type: 'deciduous',
    levels: 3,
    angle: [0, 62, 52, 44],
    children: [5, 4, 4, 0],
    force: { x: 0, y: 1, z: 0, strength: 0.012 },
    gnarliness: [0.06, 0.16, 0.2, 0.06],
    length: [20, 20, 11, 4],
    radius: [1.7, 0.6, 0.62, 0.6],
    sections: [8, 6, 4, 1],
    segments: [8, 5, 3, 3],
    start: [0, 0.5, 0.3, 0.2],
    taper: [0.6, 0.65, 0.7, 0.7],
    twist: [0, 0, 0, 0],
    leaves: { billboard: 'double', angle: 35, count: 4, start: 0.1, size: 4.3, sizeVariance: 0.3 },
  },
  metresPerUnit: 0.065,
  bark: { source: 'Bark012', repeat: [2, 1], pixels: 256 },
  sprig: {
    source: 'LeafSet016',
    grid: [3, 2],
    atlasTurn: 0,
    tone: [0.62, 0.72, 0.5],
    leaves: sprigLeaves(
      [
        { from: [0.5, 0.02], heading: 0, length: 0.8, leaves: 12, splay: 56, leafLength: 0.17 },
        { from: [0.5, 0.08], heading: 56, length: 0.46, leaves: 7, splay: 52, leafLength: 0.16 },
        { from: [0.5, 0.1], heading: -54, length: 0.46, leaves: 7, splay: 52, leafLength: 0.16 },
        { from: [0.5, 0.26], heading: 44, length: 0.42, leaves: 6, splay: 52, leafLength: 0.155 },
        { from: [0.5, 0.3], heading: -46, length: 0.4, leaves: 6, splay: 52, leafLength: 0.155 },
        { from: [0.5, 0.48], heading: 34, length: 0.34, leaves: 4, splay: 50, leafLength: 0.15 },
        { from: [0.5, 0.52], heading: -36, length: 0.32, leaves: 4, splay: 50, leafLength: 0.15 },
        { from: [0.5, 0.66], heading: 24, length: 0.22, leaves: 2, splay: 48, leafLength: 0.14 },
        { from: [0.5, 0.68], heading: -26, length: 0.2, leaves: 2, splay: 48, leafLength: 0.14 },
      ],
      6,
    ),
    pixels: 256,
    normalPixels: 128,
  },
  middle: { segments: [5, 3, 3, 3], deepestWood: 2, leafEvery: 3, leafGrowth: 1.7 },
  impostor: { frame: [256, 256], normalFrame: [96, 96] },
};

const HORNBEAM: GeneratedSpecies = {
  id: 'hornbeam',
  adoptedBy: '#1283',
  words: 'a tall, narrow crown of ascending limbs on a smooth grey stem',
  parameters: {
    type: 'deciduous',
    levels: 3,
    angle: [0, 38, 40, 42],
    children: [6, 4, 3, 0],
    force: { x: 0, y: 1, z: 0, strength: 0.02 },
    gnarliness: [0.03, 0.1, 0.16, 0.05],
    length: [30, 14, 8, 3.5],
    radius: [1.2, 0.5, 0.6, 0.6],
    sections: [9, 5, 3, 1],
    segments: [8, 5, 3, 3],
    start: [0, 0.3, 0.25, 0.2],
    taper: [0.65, 0.7, 0.7, 0.7],
    twist: [0, 0, 0, 0],
    leaves: { billboard: 'double', angle: 30, count: 4, start: 0.1, size: 3.8, sizeVariance: 0.3 },
  },
  metresPerUnit: 0.065,
  bark: { source: 'Bark005', repeat: [2, 1], pixels: 256 },
  sprig: {
    source: 'LeafSet014',
    grid: [3, 2],
    atlasTurn: 0,
    tone: [0.62, 0.72, 0.5],
    leaves: sprigLeaves(
      [
        { from: [0.5, 0.02], heading: 0, length: 0.8, leaves: 12, splay: 60, leafLength: 0.162 },
        { from: [0.5, 0.08], heading: 56, length: 0.46, leaves: 7, splay: 56, leafLength: 0.152 },
        { from: [0.5, 0.1], heading: -54, length: 0.46, leaves: 7, splay: 56, leafLength: 0.152 },
        { from: [0.5, 0.26], heading: 44, length: 0.42, leaves: 6, splay: 56, leafLength: 0.147 },
        { from: [0.5, 0.3], heading: -46, length: 0.4, leaves: 6, splay: 56, leafLength: 0.147 },
        { from: [0.5, 0.48], heading: 34, length: 0.34, leaves: 4, splay: 54, leafLength: 0.142 },
        { from: [0.5, 0.52], heading: -36, length: 0.32, leaves: 4, splay: 54, leafLength: 0.142 },
        { from: [0.5, 0.66], heading: 24, length: 0.22, leaves: 2, splay: 52, leafLength: 0.133 },
        { from: [0.5, 0.68], heading: -26, length: 0.2, leaves: 2, splay: 52, leafLength: 0.133 },
      ],
      6,
    ),
    pixels: 256,
    normalPixels: 128,
  },
  middle: { segments: [5, 3, 3, 3], deepestWood: 2, leafEvery: 3, leafGrowth: 1.7 },
  impostor: { frame: [160, 256], normalFrame: [80, 128] },
};

/**
 * The maple — #4640: a rounded, dense crown on a clean trunk, the park and
 * hedgerow tree. It wears ambientCG's `LeafSet021`, eight photographed maple
 * leaves on long stalks, and `Bark015`'s fibrous brown bark. The atlas's
 * leaves were photographed turning yellow; the tone brings them to the green
 * of the other crowns, and autumn is the runtime's (`three-renderer.ts`
 * §`withAutumn`), as every broadleaf's is.
 */
const MAPLE: GeneratedSpecies = {
  id: 'maple',
  adoptedBy: '#4640',
  words: 'a rounded, dense crown on a clean trunk',
  parameters: {
    type: 'deciduous',
    levels: 3,
    angle: [0, 54, 48, 44],
    children: [5, 4, 4, 0],
    force: { x: 0, y: 1, z: 0, strength: 0.016 },
    gnarliness: [0.04, 0.12, 0.16, 0.06],
    length: [18, 17, 9.5, 4],
    radius: [1.35, 0.58, 0.6, 0.6],
    sections: [7, 5, 3, 1],
    segments: [8, 4, 3, 3],
    start: [0, 0.45, 0.28, 0.2],
    taper: [0.6, 0.65, 0.7, 0.7],
    twist: [0, 0, 0, 0],
    leaves: { billboard: 'double', angle: 38, count: 4, start: 0.1, size: 4.4, sizeVariance: 0.3 },
  },
  metresPerUnit: 0.065,
  bark: { source: 'Bark015', repeat: [2, 1], pixels: 256 },
  sprig: {
    source: 'LeafSet021',
    grid: [4, 2],
    atlasTurn: 0,
    tone: [0.5, 0.74, 0.5],
    leaves: sprigLeaves(
      [
        { from: [0.5, 0.02], heading: 0, length: 0.8, leaves: 12, splay: 62, leafLength: 0.255 },
        { from: [0.5, 0.08], heading: 56, length: 0.46, leaves: 7, splay: 58, leafLength: 0.24 },
        { from: [0.5, 0.1], heading: -54, length: 0.46, leaves: 7, splay: 58, leafLength: 0.24 },
        { from: [0.5, 0.26], heading: 44, length: 0.42, leaves: 6, splay: 58, leafLength: 0.232 },
        { from: [0.5, 0.3], heading: -46, length: 0.4, leaves: 6, splay: 58, leafLength: 0.232 },
        { from: [0.5, 0.48], heading: 34, length: 0.34, leaves: 4, splay: 56, leafLength: 0.225 },
        { from: [0.5, 0.52], heading: -36, length: 0.32, leaves: 4, splay: 56, leafLength: 0.225 },
        { from: [0.5, 0.66], heading: 24, length: 0.22, leaves: 2, splay: 54, leafLength: 0.21 },
        { from: [0.5, 0.68], heading: -26, length: 0.2, leaves: 2, splay: 54, leafLength: 0.21 },
      ],
      8,
    ),
    pixels: 256,
    normalPixels: 128,
  },
  middle: { segments: [5, 3, 3, 3], deepestWood: 2, leafEvery: 3, leafGrowth: 1.7 },
  impostor: { frame: [256, 256], normalFrame: [96, 96] },
};

/**
 * The birch — #4640: a slender pale stem under a light, open crown whose
 * fine twigs hang. The growth force points DOWN, and the generator bends a
 * branch by it in inverse proportion to its radius, so the stem stands and
 * the twigs weep. It wears ambientCG's `LeafSet024`, small toothed leaves,
 * and `Bark007`, the palest photographed bark the list has.
 */
const BIRCH: GeneratedSpecies = {
  id: 'birch',
  adoptedBy: '#4640',
  words: 'a slender pale stem under a light, open crown of hanging twigs',
  parameters: {
    type: 'deciduous',
    levels: 3,
    angle: [0, 44, 50, 58],
    children: [7, 3, 4, 0],
    force: { x: 0, y: -1, z: 0, strength: 0.012 },
    gnarliness: [0.02, 0.08, 0.12, 0.08],
    length: [36, 11, 8, 5],
    radius: [0.85, 0.42, 0.6, 0.6],
    sections: [9, 5, 3, 1],
    segments: [7, 4, 3, 3],
    start: [0, 0.38, 0.25, 0.2],
    taper: [0.7, 0.7, 0.7, 0.7],
    twist: [0, 0, 0, 0],
    leaves: { billboard: 'double', angle: 30, count: 4, start: 0.1, size: 3.6, sizeVariance: 0.3 },
  },
  metresPerUnit: 0.065,
  bark: { source: 'Bark007', repeat: [2, 1], pixels: 256 },
  sprig: {
    source: 'LeafSet024',
    grid: [3, 3],
    atlasTurn: 0,
    tone: [0.66, 0.8, 0.5],
    leaves: sprigLeaves(
      [
        { from: [0.5, 0.02], heading: 0, length: 0.8, leaves: 12, splay: 62, leafLength: 0.145 },
        { from: [0.5, 0.08], heading: 56, length: 0.46, leaves: 7, splay: 58, leafLength: 0.136 },
        { from: [0.5, 0.1], heading: -54, length: 0.46, leaves: 7, splay: 58, leafLength: 0.136 },
        { from: [0.5, 0.26], heading: 44, length: 0.42, leaves: 6, splay: 58, leafLength: 0.132 },
        { from: [0.5, 0.3], heading: -46, length: 0.4, leaves: 6, splay: 58, leafLength: 0.132 },
        { from: [0.5, 0.48], heading: 34, length: 0.34, leaves: 4, splay: 56, leafLength: 0.128 },
        { from: [0.5, 0.52], heading: -36, length: 0.32, leaves: 4, splay: 56, leafLength: 0.128 },
        { from: [0.5, 0.66], heading: 24, length: 0.22, leaves: 2, splay: 54, leafLength: 0.119 },
        { from: [0.5, 0.68], heading: -26, length: 0.2, leaves: 2, splay: 54, leafLength: 0.119 },
      ],
      9,
    ),
    pixels: 256,
    normalPixels: 128,
  },
  middle: { segments: [5, 3, 3, 3], deepestWood: 2, leafEvery: 3, leafGrowth: 1.7 },
  impostor: { frame: [208, 256], normalFrame: [104, 128] },
};

/**
 * The street tree — #4640's "tall narrow street tree": a clear stem to above
 * head height and limbs held close and upswept, the shape a town prunes a
 * plane to. It wears ambientCG's `Bark009`, a plane's flaking cream and olive
 * bark, and `LeafSet022`'s plain oval leaves.
 */
const PLANE: GeneratedSpecies = {
  id: 'plane',
  adoptedBy: '#4640',
  words: 'a tall, narrow crown of upswept limbs over a clear, pale mottled stem: a street tree',
  parameters: {
    type: 'deciduous',
    levels: 3,
    angle: [0, 30, 34, 40],
    children: [6, 4, 3, 0],
    force: { x: 0, y: 1, z: 0, strength: 0.03 },
    gnarliness: [0.02, 0.08, 0.12, 0.05],
    length: [36, 15, 8, 3.5],
    radius: [1.25, 0.46, 0.6, 0.6],
    sections: [9, 5, 3, 1],
    segments: [8, 4, 3, 3],
    start: [0, 0.48, 0.25, 0.2],
    taper: [0.6, 0.7, 0.7, 0.7],
    twist: [0, 0, 0, 0],
    leaves: { billboard: 'double', angle: 30, count: 4, start: 0.1, size: 3.9, sizeVariance: 0.3 },
  },
  metresPerUnit: 0.065,
  bark: { source: 'Bark009', repeat: [2, 1], pixels: 256 },
  sprig: {
    source: 'LeafSet022',
    grid: [3, 2],
    atlasTurn: 0,
    tone: [0.6, 0.78, 0.5],
    leaves: sprigLeaves(
      [
        { from: [0.5, 0.02], heading: 0, length: 0.8, leaves: 12, splay: 54, leafLength: 0.17 },
        { from: [0.5, 0.08], heading: 56, length: 0.46, leaves: 7, splay: 50, leafLength: 0.16 },
        { from: [0.5, 0.1], heading: -54, length: 0.46, leaves: 7, splay: 50, leafLength: 0.16 },
        { from: [0.5, 0.26], heading: 44, length: 0.42, leaves: 6, splay: 50, leafLength: 0.155 },
        { from: [0.5, 0.3], heading: -46, length: 0.4, leaves: 6, splay: 50, leafLength: 0.155 },
        { from: [0.5, 0.48], heading: 34, length: 0.34, leaves: 4, splay: 48, leafLength: 0.15 },
        { from: [0.5, 0.52], heading: -36, length: 0.32, leaves: 4, splay: 48, leafLength: 0.15 },
        { from: [0.5, 0.66], heading: 24, length: 0.22, leaves: 2, splay: 46, leafLength: 0.14 },
        { from: [0.5, 0.68], heading: -26, length: 0.2, leaves: 2, splay: 46, leafLength: 0.14 },
      ],
      6,
    ),
    pixels: 256,
    normalPixels: 128,
  },
  middle: { segments: [5, 3, 3, 3], deepestWood: 2, leafEvery: 3, leafGrowth: 1.7 },
  impostor: { frame: [160, 256], normalFrame: [80, 128] },
};

/**
 * The fir — #1294: the generator's `evergreen`, which tapers every branch to a
 * point, grows no terminal branch from one, and shortens a limb by how far up
 * the trunk it starts (`src/lib/tree.js`, 1.1.0) — a cone of boughs on one
 * straight stem. ONE branch level: a bough carries its sprig cards itself,
 * because a card here is already a whole photographed sprig with its side
 * twigs, where a broadleaf's card is a handful of single leaves.
 *
 * It wears Poly Haven's `fir_tree_01`: its bark, and four of the seven
 * sprigs of its twig atlas, each named by the rectangle it lies in.
 * `sources.ts` §`POLY_HAVEN_TREE_MAPS` says why that asset and not
 * `fir_sapling_medium`, and why four.
 *
 * #4640: more and smaller cards along each bough, and a bough's wood in three
 * sections where it had four — the wood is behind its own needles.
 *
 * ⚠️ **A bough is 28.5 units long, where it was 30, and that is not taste.**
 * A tree is fitted to its kind's height, and a smaller card at the tip made
 * the fir 0.1 m to 0.2 m shorter with boughs as long, so it was drawn about
 * 3 % wider: wide enough that the near plane cut the second fir while its
 * near fade still drew 9 % of it, at the widest frame the stylesheet allows
 * (`near-tree-fade.test.ts` §"the fade ends before the near plane's cull
 * begins"). At 28.5 each fir is as wide for its height as it was, or a
 * little narrower (reach over height 0.288, 0.279 and 0.279, against 0.292
 * and 0.284 before), and the farthest trunk that cull drops is 4.42 m from
 * the eye, inside the fade's 4.5 m. A bough's length is not read by the
 * random stream, so the seeds' measure below stands.
 */
const FIR: GeneratedSpecies = {
  id: 'fir',
  adoptedBy: '#1294',
  words: 'a narrow cone of drooping boughs on one straight stem',
  parameters: {
    type: 'evergreen',
    levels: 1,
    angle: [0, 100, 0, 0],
    children: [100, 0, 0, 0],
    force: { x: 0, y: 1, z: 0, strength: 0 },
    gnarliness: [0.01, 0.02, 0, 0],
    length: [92, 28.5, 0, 0],
    radius: [1.6, 0.3, 0, 0],
    sections: [12, 3, 1, 1],
    segments: [8, 3, 3, 3],
    start: [0, 0.18, 0, 0],
    taper: [1, 1, 1, 1],
    twist: [0, 0, 0, 0],
    leaves: {
      billboard: 'single',
      angle: 50,
      count: 14,
      start: 0.14,
      size: 5.2,
      sizeVariance: 0.2,
    },
  },
  metresPerUnit: 0.07,
  bark: { source: 'fir_tree_01', repeat: [1, 1], pixels: 256 },
  sprig: {
    source: 'fir_tree_01',
    rects: [
      { x: 311, y: 410, width: 338, height: 386, turn: 0 },
      { x: 666, y: 39, width: 296, height: 341, turn: 0 },
      { x: 192, y: 46, width: 249, height: 275, turn: 0 },
      { x: 550, y: 99, width: 55, height: 137, turn: 0 },
    ],
    tone: [1, 1, 1],
    leaves: [
      { cell: 2, at: [0.5, 0.06], turn: 62, length: 0.46 },
      { cell: 1, at: [0.5, 0.06], turn: -62, length: 0.46 },
      { cell: 3, at: [0.2, 0.62], turn: 24, length: 0.3 },
      { cell: 3, at: [0.8, 0.6], turn: -28, length: 0.3 },
      { cell: 1, at: [0.5, 0.34], turn: 44, length: 0.4 },
      { cell: 2, at: [0.5, 0.38], turn: -46, length: 0.4 },
      { cell: 0, at: [0.5, 0.02], turn: 0, length: 0.96 },
    ],
    pixels: 256,
    normalPixels: 128,
  },
  middle: { segments: [6, 3, 3, 3], deepestWood: 0, leafEvery: 4, leafGrowth: 1.6 },
  impostor: { frame: [128, 256], normalFrame: [64, 128] },
};

/**
 * The pine — #4640: a bare stem to half its height under a high crown of
 * upswept boughs, each side branch ending in brushes of long needles. The
 * generator's `evergreen` again, so the crown narrows to its top, but with
 * TWO branch levels and the boughs starting half-way up: a fir is skirted to
 * the ground and a pine stands on its trunk.
 *
 * It wears Poly Haven's `pine_tree_01`: its bark, and the two photographed
 * needle sprigs of its twig atlas, fanned from the card's foot into a brush.
 * `sources.ts` §`POLY_HAVEN_TREE_MAPS` says where each lies and what else the
 * atlas holds.
 */
const PINE: GeneratedSpecies = {
  id: 'pine',
  adoptedBy: '#4640',
  words: 'a bare stem under a high crown of upswept boughs and brushes of long needles',
  parameters: {
    type: 'evergreen',
    levels: 2,
    angle: [0, 76, 46, 0],
    children: [30, 4, 0, 0],
    force: { x: 0, y: 1, z: 0, strength: 0.012 },
    gnarliness: [0.02, 0.06, 0.08, 0],
    length: [86, 30, 11, 0],
    radius: [1.5, 0.36, 0.6, 0],
    sections: [12, 3, 1, 1],
    segments: [8, 4, 3, 3],
    start: [0, 0.5, 0.3, 0],
    taper: [1, 1, 1, 1],
    twist: [0, 0, 0, 0],
    leaves: { billboard: 'double', angle: 38, count: 3, start: 0.3, size: 7, sizeVariance: 0.2 },
  },
  metresPerUnit: 0.07,
  bark: { source: 'pine_tree_01', repeat: [1, 1], pixels: 256 },
  sprig: {
    source: 'pine_tree_01',
    rects: [
      { x: 36, y: 45, width: 189, height: 407, turn: 0 },
      { x: 667, y: 350, width: 291, height: 180, turn: -62 },
    ],
    tone: [0.82, 1.22, 0.78],
    leaves: [
      { cell: 1, at: [0.5, 0.05], turn: 64, length: 0.62 },
      { cell: 1, at: [0.5, 0.05], turn: -62, length: 0.62 },
      { cell: 0, at: [0.5, 0.04], turn: 30, length: 0.84 },
      { cell: 0, at: [0.5, 0.04], turn: -32, length: 0.84 },
      { cell: 0, at: [0.5, 0.03], turn: 0, length: 0.95 },
    ],
    pixels: 256,
    normalPixels: 128,
  },
  middle: { segments: [6, 3, 3, 3], deepestWood: 1, leafEvery: 3, leafGrowth: 1.6 },
  impostor: { frame: [128, 256], normalFrame: [64, 128] },
};

/** Every species, in a fixed order. */
export const GENERATED_SPECIES: readonly GeneratedSpecies[] = [
  OAK,
  HORNBEAM,
  FIR,
  MAPLE,
  BIRCH,
  PLANE,
  PINE,
];

/** The species a generated tree is of. */
export function speciesOf(tree: GeneratedTree): GeneratedSpecies {
  const species = GENERATED_SPECIES.find((each) => each.id === tree.species);
  if (species === undefined) throw new Error(`${tree.name}: no species ${tree.species}`);
  return species;
}

/**
 * Every generated tree, in the order the pipeline makes them. **Three seeds a
 * species** since #4640, so the trees along a road differ in SHAPE (#621
 * already varies their size and tint): the seed is the only number that
 * differs between two trees of a species, and it moves every limb.
 *
 * ⚠️ **Until #4640 there were two of each, named `_a` and `_c`** (and the
 * fir's `_a` and `_b`), because a tree is a draw call a level a SHAPE and
 * three seeds a species put the page at `REALISTIC_WOODED_DRAW_CALLS`
 * exactly (#1289's review). That is still so, and it is now held where the
 * shapes are PLANTED and not by how many exist: `src/game/scenery-plan.ts`
 * names no more shapes in any setting than the world with no map draws, and
 * the world with no map draws the same six names it did. So the first six
 * rows keep their names, their seeds and their place in this list, and the
 * third seed of each — 2566 and 621, which #1289 generated and did not keep —
 * comes after them.
 *
 * ## One distant picture a species — #4640
 *
 * ⚠️ **Only the first tree of each species has an impostor strip**; the
 * other two name it ({@link GeneratedTree.distantAs}) and are drawn far off
 * as its eight views, each at its own height. Until #4640 every tree had its
 * own, and `generated_oak_c`, `generated_hornbeam_c` and `generated_fir_b`
 * did. With a strip a tree a mapped frame drew eight to ten more calls than
 * it does on `main` and the frozen village frame two more than its 46; with
 * a strip a species the world with no map draws three FEWER than it did.
 * What is given up is the limbs' own outline beyond the middle level: a
 * tree hands over to a picture of its species' crown, in its own bark and
 * leaves, and not of its own seed's. One far draw call for every tree would
 * make a strip a tree free again; that is not this change.
 *
 * ⚠️ **Every tree was made again by #4640**, the first six included: the
 * species' numbers changed (smaller leaves in denser sprigs, a crown lit as
 * one, {@link CROWN_LIGHT}), so no file is byte for byte the one #1283 or
 * #1294 committed, and every digest below is #4640's.
 *
 * ## The conifers' seeds — #1294, #4640
 *
 * ⚠️ **Chosen, and by a measure**: the generator starts each of a conifer's
 * boughs at a random height, and its random stream leaves gaps — with #1294's
 * own number as the fir's seed, one half-metre of the trunk between 4.5 m and
 * 5 m carried a single bough, and the tree was drawn with a bare waist. For
 * the fir the forty seeds 1294 to 1333 were generated and the boughs starting
 * in each half metre of the trunk from 1 m to 6.5 m counted; eight seeds had
 * at least six in every one, the most any had, and 1313, 1324 and 1330 are
 * three of those. #4640 changed the fir's boughs from four sections to three,
 * which the random stream reads, and measured the forty again: the same count
 * of eight, with these three still among them.
 *
 * The pine carries thirty boughs on the top half of its stem, so the same
 * count is over the half metres from 3 m to 6 m, on the twenty-four seeds
 * 4649 to 4672: 4663 has at least four in every one, the only seed that has,
 * and 4656 and 4659 are the first two of the five others with at least
 * three.
 * Nothing else was looked at to choose them.
 *
 * The broadleaves new with #4640 take the issue's number and the nine after
 * it as their seeds, in order; none was chosen.
 */
export const GENERATED_TREES: readonly GeneratedTree[] = [
  {
    name: 'generated_oak_a',
    species: 'oak',
    seed: 1283,
    geometry: {
      full: '2713e7040d3511052c035b0d88575c8939d7bcf8c52de6f49549e02dbcf0d90f',
      middle: '04cea33e55991f2b1f49ecfb258ce5d2fc9dfac08781f0242e0a9db318652b61',
    },
  },
  {
    name: 'generated_oak_c',
    species: 'oak',
    seed: 3849,
    distantAs: 'generated_oak_a',
    geometry: {
      full: '90e790fc4dd2002d839bbbc0d8cdbdbcb0447e202a35e6cd1cdadbec9c33fd4d',
      middle: '201ba57e619078337ec620fee7e7e8c4002904a614225e428d61810a6966151b',
    },
  },
  {
    name: 'generated_hornbeam_a',
    species: 'hornbeam',
    seed: 617,
    geometry: {
      full: 'f23c946b46a54a3360c4e1fabc8576e6d01bef18caa6d87681a89ce1de9c94fa',
      middle: '25bbe2524da86ae9f553bf494fe981f2309caeb54e1d03d6f29bd9712720d770',
    },
  },
  {
    name: 'generated_hornbeam_c',
    species: 'hornbeam',
    seed: 639,
    distantAs: 'generated_hornbeam_a',
    geometry: {
      full: 'e5dc0125c6ea3057ac510091d2ef22d61fc9600638c229d0ac0fd42c076ce460',
      middle: 'a81c445a1488290e110560a86778d51f72d58e49aa9fcbc688a7bf8b964e3032',
    },
  },
  {
    name: 'generated_fir_a',
    species: 'fir',
    seed: 1313,
    geometry: {
      full: 'cae5c165c44def3ec5217302426a2cced0efa6e9ccd54b044cd34d9425b77811',
      middle: 'cbd5038990c5b7c301bf3cfcb8fe23d25e833a6fb076397d8f006aa00ecd115b',
    },
  },
  {
    name: 'generated_fir_b',
    species: 'fir',
    seed: 1324,
    distantAs: 'generated_fir_a',
    geometry: {
      full: '5f617d9a7eba5edf88269eafd249e679add6a0b0ba0f1c03c43fc94614c0767c',
      middle: 'd9b006573d4ec7c8d3ae5dc665dd9762c76d7a2af22d99c98fd44d42fe68491b',
    },
  },
  {
    name: 'generated_oak_b',
    species: 'oak',
    seed: 2566,
    distantAs: 'generated_oak_a',
    geometry: {
      full: 'b935881465ba4e2490b75d7b9d28fe9e3d8f1da7b119ab3a65a407e35ccbff08',
      middle: '8cc6c098abdf33bc4d73528bd45c43d729a93575380f7ad2a9ccb8afb33e5f26',
    },
  },
  {
    name: 'generated_hornbeam_b',
    species: 'hornbeam',
    seed: 621,
    distantAs: 'generated_hornbeam_a',
    geometry: {
      full: 'baf7906f122bf3d8563b34003cd93dc3c4829990f0dfd5fc4156ccad5402fc9c',
      middle: '03b1768c9c882635b61f080bd45e6da2677cdf911bdab77b5acdb327b6793e4c',
    },
  },
  {
    name: 'generated_fir_c',
    species: 'fir',
    seed: 1330,
    distantAs: 'generated_fir_a',
    geometry: {
      full: 'ebadb45e182cbf974ff861b71bdfd3578a64760d6d7befac8311c352f78ab8b5',
      middle: 'd5bf75339da91ee37d5a2674fa8944e78502b572c4277c73f5fa6cb7a57957db',
    },
  },
  {
    name: 'generated_maple_a',
    species: 'maple',
    seed: 4640,
    geometry: {
      full: '1b66b2a2cea438cc38b81c6d7882b0fddd764debae5bc0a5cd8eb79b155b2290',
      middle: '18ae44b1f119c83af34fe11b937d144bdccb806482bcd027760c491fbd87468a',
    },
  },
  {
    name: 'generated_maple_b',
    species: 'maple',
    seed: 4641,
    distantAs: 'generated_maple_a',
    geometry: {
      full: '47d6ca805045f5c0979cea8606750fe4753a7005fa461dd69aec15d74b82fb83',
      middle: '2a04365ee017b269b57d3b3b23055d4c1defcd9d3ba3f17ce4f73f91a4cb6dab',
    },
  },
  {
    name: 'generated_maple_c',
    species: 'maple',
    seed: 4642,
    distantAs: 'generated_maple_a',
    geometry: {
      full: 'b1e64794bc400f20693d156b00b7d5e27f70eae541f2dea833cbbdcfc0c001a0',
      middle: 'b431c9631251b479e40a09ce4b8701776659360a62dab25428a0ced47da2a01e',
    },
  },
  {
    name: 'generated_birch_a',
    species: 'birch',
    seed: 4643,
    geometry: {
      full: '8d77bd84adde98b5694986b31c28b073a888642d7d031feaef9e31d816faf1c4',
      middle: '40fffe52ef2e74dbc09aee1eb2201d18060cf01821183424e159267f0db40e2f',
    },
  },
  {
    name: 'generated_birch_b',
    species: 'birch',
    seed: 4644,
    distantAs: 'generated_birch_a',
    geometry: {
      full: 'bb0494a06027ca9a999476fc12e099bb545245ae198c53ab228584498a7eaf4a',
      middle: '7a3f4b22a3544307ef8c134d11920d3a9188160dcc182706b67c299aca431279',
    },
  },
  {
    name: 'generated_birch_c',
    species: 'birch',
    seed: 4645,
    distantAs: 'generated_birch_a',
    geometry: {
      full: '0ba8c94c306c00e694a2369a59c08d829d77032a78ecff852af06b5c8ff15616',
      middle: '7e816e0038dc46764d5cebf6122fd4938cc8a033b19842c5dae1ec1c7467319f',
    },
  },
  {
    name: 'generated_plane_a',
    species: 'plane',
    seed: 4646,
    geometry: {
      full: 'd18e68621f453263e2d928edc4720e5757221e00ffc7b56fc1efc94714c4ffa7',
      middle: '7f41577770d6ac570b8b4ce45f65360c0c6a64cc11bee7317199051d26206d69',
    },
  },
  {
    name: 'generated_plane_b',
    species: 'plane',
    seed: 4647,
    distantAs: 'generated_plane_a',
    geometry: {
      full: '5e967d83dff332ce5975c987e750d89922c6a7dff0712706bc9df15b24b3ea7b',
      middle: '1a53a55b52ae9529eb67eda900f2b69a51eb344b16575fbe5d8d17deff3dc855',
    },
  },
  {
    name: 'generated_plane_c',
    species: 'plane',
    seed: 4648,
    distantAs: 'generated_plane_a',
    geometry: {
      full: 'd5e12bb957fb24853b5646bb727adf93dbbf818459f4b8b8baf06c6595a5d253',
      middle: '5f3d540621de5fd785d6469abfbb65b4f4e69e41e19a23233830912294fe8014',
    },
  },
  {
    name: 'generated_pine_a',
    species: 'pine',
    seed: 4656,
    geometry: {
      full: 'bd6b51ae4931a05e71ad647134d260f674b9837f96c958b3ac522aeb032701b4',
      middle: 'e660f5f3f99a841e4040bffd75a2d0f280efb98d77384d8eae5f4446ea9acf5d',
    },
  },
  {
    name: 'generated_pine_b',
    species: 'pine',
    seed: 4659,
    distantAs: 'generated_pine_a',
    geometry: {
      full: 'f8d720704167ff841a3afc28a710191a36195cbfb09d1f727452a8b6d2156557',
      middle: 'fee5fda79b15e74835a8ea5efbb35eb7694d651e885dde0ea791be0ea2379189',
    },
  },
  {
    name: 'generated_pine_c',
    species: 'pine',
    seed: 4663,
    distantAs: 'generated_pine_a',
    geometry: {
      full: 'eb88b4a3de26ef794f13075f43a5971b382d647403720ce9b8241fe9dd5c23bc',
      middle: '5bfaf484501d4f06a2289f638e10f266fa80a763e8d1420182a8f3fe3986aa1c',
    },
  },
];

/** The plan that makes a species' FULL level: its own numbers, nothing left out. */
export function fullPlan(species: GeneratedSpecies): LevelPlan {
  return {
    segments: species.parameters.segments,
    deepestWood: species.parameters.levels,
    leafEvery: 1,
    leafGrowth: 1,
  };
}

/** The plan for one level of a species. */
export function levelPlan(species: GeneratedSpecies, level: GeneratedLevel): LevelPlan {
  return level === 'full' ? fullPlan(species) : species.middle;
}

/** Writes a species' parameters, a seed and a plan's sides onto a generator's options. */
function configure(tree: EzTree, parameters: TreeParameters, seed: number, plan: LevelPlan): void {
  const { options } = tree;
  options.seed = seed;
  options.type = parameters.type;
  // The generator's own images are not taken: no bark map is asked for.
  options.bark.textured = false;
  options.trellis.enabled = false;
  const branch = options.branch;
  branch.levels = parameters.levels;
  branch.force.direction.x = parameters.force.x;
  branch.force.direction.y = parameters.force.y;
  branch.force.direction.z = parameters.force.z;
  branch.force.strength = parameters.force.strength;
  for (let level = 0; level < 4; level += 1) {
    branch.angle[level] = parameters.angle[level] as number;
    branch.children[level] = parameters.children[level] as number;
    branch.gnarliness[level] = parameters.gnarliness[level] as number;
    branch.length[level] = parameters.length[level] as number;
    branch.radius[level] = parameters.radius[level] as number;
    branch.sections[level] = parameters.sections[level] as number;
    branch.segments[level] = plan.segments[level] as number;
    branch.start[level] = parameters.start[level] as number;
    branch.taper[level] = parameters.taper[level] as number;
    branch.twist[level] = parameters.twist[level] as number;
  }
  options.leaves.billboard = parameters.leaves.billboard;
  options.leaves.angle = parameters.leaves.angle;
  options.leaves.count = parameters.leaves.count;
  options.leaves.start = parameters.leaves.start;
  options.leaves.size = parameters.leaves.size;
  options.leaves.sizeVariance = parameters.leaves.sizeVariance;
}

/**
 * Below this, a position (in metres) or a normal's component is the rounding
 * left over from a sine or cosine that should have come to zero, and it is
 * stored as zero — #4640.
 *
 * ⚠️ **Which side of zero that rounding lands on is the processor's.** The
 * generator turns a ring of bark about its branch with `Math.sin` and
 * `Math.cos`, and where the answer should be 0 an arm64 build of Node gives
 * 4.2e-17 where an x64 build gives 0, or 9.7e-17 against 5.6e-17. Everywhere
 * else two such answers differ in a double's last place and round to one
 * float32; next to zero a float32 holds both exactly, so the level's digest
 * moved between the machine the trees are made on and CI's: five of
 * #4640's forty-two, in fifteen numbers, every one a bark normal. The twelve
 * digests before #4640 held such numbers too and happened to agree.
 *
 * Measured over the forty-two levels: no such number is over 5.6e-16, and the
 * smallest number that is a real coordinate is 6.8e-9, so this sits where
 * there is nothing on either side of it for a rounding to move across.
 */
export const ROUNDING_RESIDUE = 1e-12;

/** A coordinate as it is stored: {@link ROUNDING_RESIDUE}. */
const settled = (value: number): number => (Math.abs(value) < ROUNDING_RESIDUE ? 0 : value);

/** The vertices one leaf card holds: a quad, or two crossed. */
function cardVertices(parameters: TreeParameters): number {
  return parameters.leaves.billboard === 'double' ? 8 : 4;
}

/**
 * One level of one tree, generated — the numbers Blender is handed.
 *
 * `tree` is a fresh EZ-Tree `Tree` from the pinned release (`ez-tree.ts`). Its
 * options are overwritten whole, `generate()` is run once, and its plain
 * arrays are read: every position multiplied by the species' metres a unit,
 * the bark's coordinates by its repeat, the wood deeper than the plan keeps
 * left out, and the leaf cards the plan does not keep left out with the rest
 * enlarged about the point each grows from.
 *
 * A leaf card's normal is the CROWN's, not its own face's — #4640,
 * {@link crownNormal}: computed here from the card's corners and the middle
 * of the whole crown, so that it is these numbers and not a three.js
 * release's. Its coordinates are turned for glTF.
 */
export function treeLevel(
  tree: EzTree,
  species: GeneratedSpecies,
  seed: number,
  plan: LevelPlan,
): TreeGeometry {
  const { parameters, metresPerUnit: scale } = species;
  configure(tree, parameters, seed, plan);
  // Which of the wood's indices belong to a branch of which level: the
  // generator appends a branch's indices in one call, after its vertices.
  const spans: { readonly from: number; readonly level: number }[] = [];
  const appendIndices = tree.generateBranchIndices.bind(tree);
  tree.generateBranchIndices = (indexOffset, branch) => {
    spans.push({ from: tree.branches.indices.length, level: branch.level });
    appendIndices(indexOffset, branch);
  };
  tree.generate();
  const wood = tree.branches;
  const keptIndices: number[] = [];
  spans.forEach((span, at) => {
    if (span.level > plan.deepestWood) return;
    const to = spans[at + 1]?.from ?? wood.indices.length;
    for (let index = span.from; index < to; index += 1)
      keptIndices.push(wood.indices[index] as number);
  });
  // Only the vertices a kept triangle names, in their first-use order.
  const remap = new Map<number, number>();
  for (const index of keptIndices) if (!remap.has(index)) remap.set(index, remap.size);
  const barkPositions = new Float32Array(remap.size * 3);
  const barkNormals = new Float32Array(remap.size * 3);
  const barkUvs = new Float32Array(remap.size * 2);
  for (const [from, to] of remap) {
    for (let axis = 0; axis < 3; axis += 1) {
      barkPositions[to * 3 + axis] = settled((wood.verts[from * 3 + axis] as number) * scale);
      barkNormals[to * 3 + axis] = settled(wood.normals[from * 3 + axis] as number);
    }
    barkUvs[to * 2] = (wood.uvs[from * 2] as number) * species.bark.repeat[0];
    barkUvs[to * 2 + 1] = (wood.uvs[from * 2 + 1] as number) * species.bark.repeat[1];
  }
  const bark: MeshPart = {
    positions: barkPositions,
    normals: barkNormals,
    uvs: barkUvs,
    indices: Uint32Array.from(keptIndices, (index) => remap.get(index) as number),
  };

  const perCard = cardVertices(parameters);
  const cards = tree.leaves.verts.length / 3 / perCard;
  // The crown, from EVERY card the generator made, so that a level which
  // keeps one card in three is lit as the same crown the full level is.
  const crown = crownMiddle(tree.leaves.verts, scale);
  const kept: number[] = [];
  for (let card = 0; card < cards; card += 1) if (card % plan.leafEvery === 0) kept.push(card);
  const leafPositions = new Float32Array(kept.length * perCard * 3);
  const leafNormals = new Float32Array(kept.length * perCard * 3);
  const leafUvs = new Float32Array(kept.length * perCard * 2);
  const leafIndices = new Uint32Array(kept.length * (perCard / 4) * 6);
  kept.forEach((card, slot) => {
    const first = card * perCard;
    // The card grows from the middle of its first quad's lower edge: corners 1 and 2.
    const root = [0, 1, 2].map(
      (axis) =>
        ((tree.leaves.verts[(first + 1) * 3 + axis] as number) +
          (tree.leaves.verts[(first + 2) * 3 + axis] as number)) /
        2,
    );
    for (let corner = 0; corner < perCard; corner += 1) {
      const from = first + corner;
      const to = slot * perCard + corner;
      for (let axis = 0; axis < 3; axis += 1) {
        const grown =
          (root[axis] as number) +
          ((tree.leaves.verts[from * 3 + axis] as number) - (root[axis] as number)) *
            plan.leafGrowth;
        leafPositions[to * 3 + axis] = settled(grown * scale);
      }
      leafUvs[to * 2] = tree.leaves.uvs[from * 2] as number;
      // glTF's v runs DOWN a picture and the generator's runs up it: turned
      // here, so the card's root is the foot of the sprig's picture.
      leafUvs[to * 2 + 1] = 1 - (tree.leaves.uvs[from * 2 + 1] as number);
    }
    for (let quad = 0; quad < perCard / 4; quad += 1) {
      const base = slot * perCard + quad * 4;
      const corner = (which: number, axis: number): number =>
        leafPositions[(base + which) * 3 + axis] as number;
      const edge = (to: number): number[] =>
        [0, 1, 2].map((axis) => corner(to, axis) - corner(0, axis));
      const [ax, ay, az] = edge(1) as [number, number, number];
      const [bx, by, bz] = edge(2) as [number, number, number];
      const cross = [ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx] as const;
      const length = Math.hypot(cross[0], cross[1], cross[2]) || 1;
      const face: Vector = [cross[0] / length, cross[1] / length, cross[2] / length];
      const middle = [0, 1, 2].map(
        (axis) => (corner(0, axis) + corner(1, axis) + corner(2, axis) + corner(3, axis)) / 4,
      ) as unknown as Vector;
      const normal = crownNormal(face, middle, crown);
      for (let which = 0; which < 4; which += 1) {
        for (let axis = 0; axis < 3; axis += 1) {
          leafNormals[(base + which) * 3 + axis] = settled(normal[axis] as number);
        }
      }
      // ⚠️ The side the normal is on is the card's FRONT. The runtime draws a
      // card on both sides and turns a back face's normal over, so a card
      // wound against its normal would be lit as the far side of the crown.
      const front = face[0] * normal[0] + face[1] * normal[1] + face[2] * normal[2] >= 0;
      leafIndices.set(
        front
          ? [base, base + 1, base + 2, base, base + 2, base + 3]
          : [base, base + 2, base + 1, base, base + 3, base + 2],
        (slot * (perCard / 4) + quad) * 6,
      );
    }
  });
  return {
    bark,
    leaves: { positions: leafPositions, normals: leafNormals, uvs: leafUvs, indices: leafIndices },
  };
}

type Vector = readonly [number, number, number];

/**
 * How a leaf card is lit: as part of ONE crown — #4640's "softer crown
 * light".
 *
 * Until #4640 a card's normal was its own face's. A crown is some hundreds of
 * cards at every angle, so half of them faced away from the sun and each was
 * lit by its own tilt: the canopy read as flat cut-outs, light and dark by
 * turns, and its impostor — Blender's picture of the same cards under one
 * sun — was speckled the same way.
 *
 * - `outward` — the share of a card's normal that is the crown's own way out
 *   at the card, from the crown's middle ({@link crownMiddle}); the rest is
 *   the card's own face, turned to the side that looks out. So the lit side
 *   of a tree is light and its far side is shaded, and a card still differs a
 *   little from its neighbour.
 * - `up`, `down` — how far the result may lean off level, as its rise over
 *   its run. ⚠️ **Kept near the horizontal, for `src/game/grown-trees.ts`
 *   §`GROWN_NORMAL_LEAN`'s reason and with its numbers**: the runtime turns a
 *   card's normal over for whoever sees its back, and this world has next to
 *   no light from below the horizon, so a normal that points up from one side
 *   is a black card from the other.
 */
export const CROWN_LIGHT = { outward: 0.55, up: 0.4, down: 0.2 } as const;

/** The middle of a crown: the mean of every leaf card's corners, in metres. */
export function crownMiddle(verts: readonly number[], metresPerUnit: number): Vector {
  let [x, y, z] = [0, 0, 0];
  for (let at = 0; at + 2 < verts.length; at += 3) {
    x += verts[at] as number;
    y += verts[at + 1] as number;
    z += verts[at + 2] as number;
  }
  const count = Math.max(1, verts.length / 3);
  return [(x / count) * metresPerUnit, (y / count) * metresPerUnit, (z / count) * metresPerUnit];
}

/**
 * The normal a leaf card is lit by: `face`, the card's own unit normal,
 * turned to the side that looks out of the crown and mixed with the way out
 * of the crown at `middle`, the card's own middle; then held near the
 * horizontal. @see CROWN_LIGHT
 */
export function crownNormal(face: Vector, middle: Vector, crown: Vector): Vector {
  const away: Vector = [middle[0] - crown[0], middle[1] - crown[1], middle[2] - crown[2]];
  const far = Math.hypot(away[0], away[1], away[2]);
  // A card at the very middle of the crown has no way out: its own face is all it has.
  const out: Vector = far > 1e-6 ? [away[0] / far, away[1] / far, away[2] / far] : face;
  const side = face[0] * out[0] + face[1] * out[1] + face[2] * out[2] < 0 ? -1 : 1;
  const own = 1 - CROWN_LIGHT.outward;
  const mixed: Vector = [
    face[0] * side * own + out[0] * CROWN_LIGHT.outward,
    face[1] * side * own + out[1] * CROWN_LIGHT.outward,
    face[2] * side * own + out[2] * CROWN_LIGHT.outward,
  ];
  const level = Math.hypot(mixed[0], mixed[2]);
  // Straight up or down: the way out from the trunk's axis, or along x on it.
  const fromAxis = Math.hypot(middle[0], middle[2]);
  const flat: readonly [number, number] =
    level > 1e-3
      ? [mixed[0] / level, mixed[2] / level]
      : fromAxis > 1e-6
        ? [middle[0] / fromAxis, middle[2] / fromAxis]
        : [1, 0];
  const rise = Math.min(
    CROWN_LIGHT.up,
    Math.max(-CROWN_LIGHT.down, level > 1e-3 ? mixed[1] / level : Math.sign(mixed[1])),
  );
  const length = Math.hypot(1, rise);
  return [flat[0] / length, rise / length, flat[1] / length];
}

/** How many triangles a level holds. */
export function trianglesOf(geometry: TreeGeometry): number {
  return (geometry.bark.indices.length + geometry.leaves.indices.length) / 3;
}

const PART_ARRAYS = ['positions', 'normals', 'uvs', 'indices'] as const;

const bytesOf = (array: Float32Array | Uint32Array): Uint8Array =>
  new Uint8Array(array.buffer, array.byteOffset, array.byteLength);

/**
 * SHA-256 of a level's numbers: each array's name and length, then its bytes,
 * little-endian, the bark first. It is the digest of what Blender is handed,
 * whatever the JSON round it is written in looks like.
 */
export function geometryDigest(geometry: TreeGeometry): string {
  const hash = createHash('sha256');
  for (const part of ['bark', 'leaves'] as const) {
    for (const name of PART_ARRAYS) {
      const array = geometry[part][name];
      hash.update(`${part}.${name} ${String(array.length)}\n`);
      hash.update(bytesOf(array));
    }
  }
  return hash.digest('hex');
}

/** The material names a generated tree's two parts carry, in the file and at runtime. */
export const GENERATED_MATERIALS = { bark: 'bark', leaves: 'leaves' } as const;

/**
 * A level as a glTF 2.0 document and its one binary buffer — what
 * `blender/process_generated_tree.py` imports: ONE mesh of two primitives, the
 * bark and the leaf cards, each naming a material that carries nothing but its
 * name. The script gives each its maps.
 */
export function levelGltf(
  geometry: TreeGeometry,
  name: string,
  binaryName: string,
): { readonly json: string; readonly binary: Uint8Array } {
  const pieces: Uint8Array[] = [];
  const bufferViews: Record<string, number>[] = [];
  const accessors: Record<string, unknown>[] = [];
  let offset = 0;
  const add = (array: Float32Array | Uint32Array, type: string, bounds: boolean): number => {
    const bytes = bytesOf(array);
    bufferViews.push({ buffer: 0, byteOffset: offset, byteLength: bytes.byteLength });
    pieces.push(bytes);
    offset += bytes.byteLength;
    const width = type === 'VEC3' ? 3 : type === 'VEC2' ? 2 : 1;
    const accessor: Record<string, unknown> = {
      bufferView: bufferViews.length - 1,
      componentType: array instanceof Uint32Array ? 5125 : 5126,
      count: array.length / width,
      type,
    };
    if (bounds) {
      const low = [Infinity, Infinity, Infinity];
      const high = [-Infinity, -Infinity, -Infinity];
      for (let at = 0; at < array.length; at += 1) {
        const axis = at % 3;
        low[axis] = Math.min(low[axis] as number, array[at] as number);
        high[axis] = Math.max(high[axis] as number, array[at] as number);
      }
      accessor['min'] = low;
      accessor['max'] = high;
    }
    accessors.push(accessor);
    return accessors.length - 1;
  };
  const primitive = (part: MeshPart, material: number): Record<string, unknown> => ({
    attributes: {
      POSITION: add(part.positions, 'VEC3', true),
      NORMAL: add(part.normals, 'VEC3', false),
      TEXCOORD_0: add(part.uvs, 'VEC2', false),
    },
    indices: add(part.indices, 'SCALAR', false),
    material,
    mode: 4,
  });
  const primitives = [primitive(geometry.bark, 0), primitive(geometry.leaves, 1)];
  const binary = new Uint8Array(offset);
  let at = 0;
  for (const piece of pieces) {
    binary.set(piece, at);
    at += piece.byteLength;
  }
  const json = JSON.stringify({
    asset: { version: '2.0', generator: 'On Your Left generated-trees.ts' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ name, mesh: 0 }],
    meshes: [{ name, primitives }],
    materials: [{ name: GENERATED_MATERIALS.bark }, { name: GENERATED_MATERIALS.leaves }],
    accessors,
    bufferViews,
    buffers: [{ uri: binaryName, byteLength: binary.byteLength }],
  });
  return { json, binary };
}

/** A tree's size as every level of it records it: the FULL level's. */
export interface TreeSize {
  /** From the ground to its highest point, metres. */
  readonly heightMetres: number;
  /** Twice its furthest reach from the trunk's axis, in any direction in plan, metres. */
  readonly widthMetres: number;
}

/**
 * The size of a FULL level — what the runtime sizes the tree, its middle
 * level and its impostor by. ⚠️ **About the trunk, not about the bounding
 * box's middle**: a generated tree stands with its trunk on the origin, where
 * the runtime lays its ground blob (#620), so its width is twice its reach
 * from there — a RADIUS, the furthest any point is from the axis in plan — and
 * the impostor's frame, centred on the trunk, holds all of it from each of its
 * eight sides, the diagonal ones too.
 */
export function treeSize(full: TreeGeometry): TreeSize {
  let height = 0;
  let reach = 0;
  for (const part of [full.bark, full.leaves]) {
    for (let at = 0; at < part.positions.length; at += 3) {
      height = Math.max(height, part.positions[at + 1] as number);
      reach = Math.max(
        reach,
        Math.hypot(part.positions[at] as number, part.positions[at + 2] as number),
      );
    }
  }
  return { heightMetres: height, widthMetres: reach * 2 };
}

/** Where the upstream maps a run reads are, on the machine that runs it. */
export interface RunPaths {
  readonly barkColour: string;
  readonly barkNormal: string;
  readonly leafColour: string;
  readonly leafOpacity: string;
  readonly leafNormal: string;
}

/**
 * Every number of a run that is this file's and NOT the geometry's: what
 * `blender/process_generated_tree.py` reads beside the level it imports — the
 * sprig's leaves, its atlas's grid and turn or its rectangles, its tone, the sizes of every map
 * and of the impostor's frames, and whether the level has maps at all.
 *
 * ⚠️ **{@link geometryDigest} sees none of these.** The generator does not
 * read them, so a shoot's heading can be edited and every tree's geometry is
 * the recorded one — while the leaf card Blender would draw is not the one
 * committed (#1289's review, which did exactly that and saw nothing go red).
 * {@link runNumbersDigest} is therefore part of a tree's recorded input
 * (`sources.ts` §`generatedInputDigest`), and {@link runPlan} is built from
 * this and nothing else of the species, so a number Blender is told cannot be
 * one the record leaves out; `generated-trees.test.ts` holds that.
 */
export interface RunNumbers {
  readonly name: string;
  readonly level: GeneratedLevel;
  /** A middle level wears the full level's maps at runtime (#617). */
  readonly maps: boolean;
  readonly impostor: GeneratedSpecies['impostor'] | null;
  readonly bark: { readonly pixels: number };
  readonly sprig: AtlasCells &
    Pick<GeneratedSpecies['sprig'], 'tone' | 'leaves' | 'pixels' | 'normalPixels'>;
}

/** @see RunNumbers. `species` is the tree's own unless a test hands it another. */
export function runNumbers(
  tree: GeneratedTree,
  level: GeneratedLevel,
  species: GeneratedSpecies = speciesOf(tree),
): RunNumbers {
  return {
    name: tree.name,
    level,
    maps: level === 'full',
    // #4640: and only of a tree that is its species' distant picture.
    impostor: level === 'full' && tree.distantAs === undefined ? species.impostor : null,
    bark: { pixels: species.bark.pixels },
    sprig: {
      // The cells first, and a grid's two numbers in the order #1283 wrote
      // them: this object's JSON is digested, and the broadleaves' digests
      // are in sixteen committed rows.
      ...('rects' in species.sprig
        ? { rects: species.sprig.rects }
        : { grid: species.sprig.grid, atlasTurn: species.sprig.atlasTurn }),
      tone: species.sprig.tone,
      leaves: species.sprig.leaves,
      pixels: species.sprig.pixels,
      normalPixels: species.sprig.normalPixels,
    },
  };
}

/** SHA-256 of {@link runNumbers} as JSON: the half of a run's plan no geometry digest covers. */
export function runNumbersDigest(
  tree: GeneratedTree,
  level: GeneratedLevel,
  species: GeneratedSpecies = speciesOf(tree),
): string {
  return createHash('sha256')
    .update(JSON.stringify(runNumbers(tree, level, species)))
    .digest('hex');
}

/**
 * What `blender/process_generated_tree.py` is told about one level of one
 * tree: {@link runNumbers}, what the geometry measures, and the machine's
 * paths. Every number is this file's, and only the paths are the machine's.
 */
export function runPlan(
  tree: GeneratedTree,
  level: GeneratedLevel,
  geometry: TreeGeometry,
  size: TreeSize,
  paths: RunPaths,
): Readonly<Record<string, unknown>> {
  const numbers = runNumbers(tree, level);
  return {
    name: numbers.name,
    level: numbers.level,
    maps: numbers.maps,
    triangles: trianglesOf(geometry),
    heightMetres: size.heightMetres,
    widthMetres: size.widthMetres,
    impostor: numbers.impostor,
    bark: { colour: paths.barkColour, normal: paths.barkNormal, ...numbers.bark },
    sprig: {
      colour: paths.leafColour,
      opacity: paths.leafOpacity,
      normal: paths.leafNormal,
      ...numbers.sprig,
    },
  };
}
