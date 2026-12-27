// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **A broadleaf with its leaves down** — #4860.
 *
 * ## The same tree
 *
 * A committed broadleaf holds its trunk, limbs and branches as wood, and each
 * of its leaf cards is a square that grows from a branch. Drawn without its
 * cards it is a trunk with a few sticks, which is what #4860 asks not to see:
 * the finest twigs were never modelled. So in winter a card stays where it is
 * and is drawn as the TWIGS its leaves grew on ({@link twigCard}): no triangle,
 * no draw call and no model file more, and a tree is the same tree in January
 * as in June, at its full level and its middle one. A third of its cards are
 * enough, and what a ride's winter may cost ({@link TWIG_CARDS}).
 *
 * The distant picture is that same tree with those same cards, drawn once by
 * `tools/realistic/draw-bare-trees.ts` to {@link BARE_ATLAS}.
 *
 * ## A twig is finer than a pixel
 *
 * Cut at half coverage as a leaf is, a crown of twigs is a scatter of dots
 * that crawl as the rider moves. So a twig is BLENDED, by its coverage: what
 * is behind it shows through, and a crown reads as a haze
 * (`three-renderer.ts` §`withBareWinter`).
 *
 * ## The leaves go one by one
 *
 * {@link leavesIn} reads `season.ts`' two weights. Between full leaf and bare,
 * each leaf-sized piece of a crown is either still in leaf or down
 * ({@link LEAF_FALL_GLSL}), and every tree is a little earlier or later than
 * the next — by the same share at every level, so a tree does not change as it
 * comes nearer.
 *
 * Pure: no rendering library, no file, no clock. {@link twigCard} uses only
 * `+ − × ÷`, `Math.sqrt`, `Math.imul` and rounding, which ECMAScript defines
 * exactly, so the committed atlas is redrawn the same on every machine.
 */

import { GROWN_LEAF_ATLAS } from './grown-maps';
import type { LightTrees } from './light-file';
import { SCENERY_SPECIES, speciesOfShape } from './scenery-plan';
import type { Nature } from './season';

/** What a route's season leaves on its broadleaves. @see leavesIn */
export interface Leaves {
  /** The share of the leaves that are down: 0 in full leaf, 1 bare. */
  readonly bare: number;
  /** How far the leaves still up have turned, for `three-renderer.ts` §`withAutumn`. */
  readonly turned: number;
}

/**
 * The winter weight at which the last leaf is down: **0.35**, which past 40°
 * north is 5 December, and 7 March on the way back.
 */
export const BARE_FROM_WINTER = 0.35;

/**
 * The leaves on a route's broadleaves in its {@link Nature}: thinning from the
 * day winter's weight leaves nought, down at {@link BARE_FROM_WINTER}, and
 * back the same way in spring, green. Eased at both ends. Those still up keep
 * the colour they had when the first of them fell (`season.ts` §`Nature.held`):
 * without it the last leaves of November turned green again, and in the south,
 * where some are up until January, those of late December (#4886).
 */
export function leavesIn({ autumn, winter, held = 0 }: Nature): Leaves {
  const share = Math.min(1, Math.max(0, winter / BARE_FROM_WINTER));
  const bare = share * share * (3 - 2 * share);
  return { bare, turned: Math.max(autumn, held) };
}

/** A colour as three linear channels. */
export type Linear = readonly [number, number, number];

/** What one species' mesh is with its leaves down. */
export interface BareWear {
  /** Its twigs' colour, linear. */
  readonly twig: Linear;
  /** How many of its leaf card's pictures lie side by side in its map, across and down. */
  readonly cells?: readonly [number, number];
}

/** A broadleaf tree with its leaves down, close to and far off. */
export interface BareLook extends BareWear {
  /** Its trunk's colour, as its bark reads from afar, linear: the distant picture's. */
  readonly bark: Linear;
}

/** The broadleaves that go bare, by `scenery-plan.ts` §`SCENERY_SPECIES`' ids. */
export const BARE_SPECIES = ['oak', 'hornbeam', 'maple', 'birch', 'plane'] as const;

export type BareSpecies = (typeof BARE_SPECIES)[number];

/** Each species with its leaves down. */
export const BARE_LOOKS: Readonly<Record<BareSpecies, BareLook>> = {
  oak: { twig: [0.21, 0.175, 0.14], bark: [0.28, 0.21, 0.1] },
  hornbeam: { twig: [0.2, 0.175, 0.15], bark: [0.13, 0.12, 0.09] },
  maple: { twig: [0.21, 0.175, 0.145], bark: [0.27, 0.2, 0.11] },
  birch: { twig: [0.16, 0.13, 0.115], bark: [0.74, 0.63, 0.43] },
  plane: { twig: [0.2, 0.175, 0.145], bark: [0.95, 0.85, 0.55] },
};

/** The hawthorn's: the one bush planted that sheds and is not a tree. It is never drawn far off. */
const BARE_THORN: BareWear = {
  twig: [0.17, 0.14, 0.12],
  cells: [GROWN_LEAF_ATLAS.columns, GROWN_LEAF_ATLAS.rows],
};

/** What a shape is with its leaves down, or `undefined`: a conifer, or a bush that keeps its own. */
export function bareWearOf(shape: string): BareWear | undefined {
  const tree = bareSpeciesOf(shape);
  if (tree !== undefined) return BARE_LOOKS[tree];
  return speciesOfShape(shape)?.id === 'thorn' ? BARE_THORN : undefined;
}

/** The bare species a shape is of, or `undefined`: a conifer, a bush, or a tree with no bare picture. */
export function bareSpeciesOf(shape: string): BareSpecies | undefined {
  const id = speciesOfShape(shape)?.id;
  return BARE_SPECIES.find((each) => each === id);
}

/**
 * Every tree the distant picture holds, in the order of its cells — #5002:
 * each committed seed of each {@link BARE_SPECIES}, so a tree hands over from
 * its own limbs to its own limbs. Until #5002 it held each species' first.
 */
export const BARE_TREES: readonly string[] = BARE_SPECIES.flatMap(
  (id) => SCENERY_SPECIES.find((species) => species.id === id)?.shapes ?? [],
);

/**
 * The bare trees' distant picture: a strip a tree, in {@link BARE_TREES}'
 * order along a row and then down, two strips to a row so that it is no wider
 * or taller than 2 048 texels. A strip is **4** of the eight views a tree's leafy
 * strip has. The other four are these seen from behind, which with no
 * perspective is the mirror image. Every cell is square whatever its tree's
 * shape, and holds what that tree's own strip's frame does.
 */
export const BARE_ATLAS = { views: 4, columns: 2, rows: 8, cellPixels: 256 } as const;

/** Where a tree's strip is in {@link BARE_ATLAS}, or `undefined`: a tree it does not hold. */
export function bareStripOf(
  shape: string,
): { readonly column: number; readonly row: number } | undefined {
  const at = BARE_TREES.indexOf(shape);
  if (at < 0) return undefined;
  return { column: at % BARE_ATLAS.columns, row: Math.floor(at / BARE_ATLAS.columns) };
}

/** The twig card's side, texels: a leaf card's own. */
export const TWIG_CARD_PIXELS = 256;

type Point = readonly [number, number];

/** A tapering stroke of the twig card, in shares of its side from its foot's left end. */
interface Stroke {
  readonly from: Point;
  readonly to: Point;
  /** Its width at each end. */
  readonly width: Point;
}

/** A stream of uniform numbers in `[0, 1)` from one seed (mulberry32). */
function stream(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b_79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/** `way` turned to its left by the angle whose tangent is `tangent`. */
function turned([x, y]: Point, tangent: number): Point {
  const [across, up] = [x - tangent * y, y + tangent * x];
  const length = Math.sqrt(across * across + up * up);
  return [across / length, up / length];
}

/** How thin a twig ends, as a share of the card's side: a texel. */
const TWIG_TIP = 0.0045;

/** How many bends a stem of the sprig has, by its order: the leader, its shoots, theirs, and theirs. */
const BENDS = [7, 5, 3, 3] as const;

/** The sprig's strokes: a leader from the middle of the card's foot, and three orders of shoots. */
function twigStrokes(): readonly Stroke[] {
  const next = stream(4860);
  const strokes: Stroke[] = [];
  const grow = (
    foot: Point,
    heading: Point,
    length: number,
    width: number,
    order: number,
  ): void => {
    const bends = BENDS[order] as number;
    let [at, way, wide] = [foot, heading, width];
    let side = next() < 0.5 ? 1 : -1;
    for (let bend = 0; bend < bends; bend += 1) {
      way = turned(way, (next() - 0.5) * 0.36);
      const to: Point = [at[0] + (way[0] * length) / bends, at[1] + (way[1] * length) / bends];
      const thin = Math.max(TWIG_TIP, wide - (width - TWIG_TIP) / bends);
      strokes.push({ from: at, to, width: [wide, thin] });
      [at, wide] = [to, thin];
      if (order + 1 < BENDS.length && (order === 0 || bend + 1 < bends)) {
        const share = order === 0 ? 0.62 - bend * 0.055 : 0.5;
        const reach = length * share * (0.8 + next() * 0.4);
        grow(at, turned(way, (0.68 + next() * 0.9) * side), reach, wide * 0.7, order + 1);
        side = -side;
      }
    }
  };
  grow([0.5, 0], [0, 1], 0.82, 0.016, 0);
  return strokes;
}

/** One picture of coverage, 0 to 255 a texel, its rows from the TOP. */
export interface Coverage {
  readonly side: number;
  readonly texels: Uint8Array;
}

function drawTwigs(side: number): Uint8Array {
  const cover = new Uint8Array(side * side);
  for (const { from, to, width } of twigStrokes()) {
    const [ax, ay] = [from[0] * side, from[1] * side];
    const [dx, dy] = [to[0] * side - ax, to[1] * side - ay];
    const reach = (width[0] * side) / 2 + 1;
    const square = Math.max(1e-9, dx * dx + dy * dy);
    const span = (start: number, run: number): Point => [
      Math.max(0, Math.floor(Math.min(start, start + run) - reach)),
      Math.min(side - 1, Math.ceil(Math.max(start, start + run) + reach)),
    ];
    const [left, right] = span(ax, dx);
    const [low, high] = span(ay, dy);
    for (let row = low; row <= high; row += 1) {
      for (let column = left; column <= right; column += 1) {
        const [px, py] = [column + 0.5 - ax, row + 0.5 - ay];
        const along = Math.min(1, Math.max(0, (px * dx + py * dy) / square));
        const [ox, oy] = [px - dx * along, py - dy * along];
        const half = ((width[0] + (width[1] - width[0]) * along) * side) / 2;
        const ink = Math.min(1, Math.max(0, half + 0.5 - Math.sqrt(ox * ox + oy * oy)));
        // The rows are kept from the top, and the card grows from its foot.
        const texel = (side - 1 - row) * side + column;
        cover[texel] = Math.max(cover[texel] as number, Math.round(ink * 255));
      }
    }
  }
  return cover;
}

/** `texels` at half its side, each the mean of four. */
function halved(side: number, texels: ArrayLike<number>): Float64Array {
  const half = side / 2;
  const out = new Float64Array(half * half);
  for (let at = 0; at < out.length; at += 1) {
    const from = Math.floor(at / half) * 2 * side + (at % half) * 2;
    out[at] =
      ((texels[from] as number) +
        (texels[from + 1] as number) +
        (texels[from + side] as number) +
        (texels[from + side + 1] as number)) /
      4;
  }
  return out;
}

let drawn: readonly Coverage[] | undefined;

/**
 * The twig card: the share of each texel that is twig, its colour being the
 * species', and every smaller size of it, each texel the mean of the four it
 * stands for. Drawn once and kept.
 */
export function twigCard(): readonly Coverage[] {
  if (drawn !== undefined) return drawn;
  let side: number = TWIG_CARD_PIXELS;
  let texels: ArrayLike<number> = drawTwigs(side);
  const levels: Coverage[] = [];
  for (; ; side /= 2) {
    levels.push({ side, texels: Uint8Array.from(texels, Math.round) });
    if (side === 1) break;
    texels = halved(side, texels);
  }
  drawn = levels;
  return levels;
}

/**
 * How much more of a pixel a card's twigs take than they cover, from afar.
 * The nearest card a pixel meets hides the ones behind it, where a real crown
 * is seen through to its far side, so a crown would be thinner than its wood.
 * Set so that the meshes are as dense as the distant picture, which is drawn
 * through every card.
 */
export const TWIG_DEPTH = 1.7;

/**
 * The twig card as the meshes read it: {@link twigCard}, its smaller sizes
 * {@link TWIG_DEPTH} denser from the fourth on and part of the way there
 * before it. Whole, it is the twigs themselves.
 */
export function twigLevels(): readonly Coverage[] {
  return twigCard().map(({ side, texels }, step) => {
    const denser = 1 + (TWIG_DEPTH - 1) * Math.min(1, step / 4);
    return { side, texels: texels.map((texel) => Math.min(255, Math.round(texel * denser))) };
  });
}

/**
 * The least of a pixel twigs may cover and be drawn. Blended, every fragment
 * that is kept is paid for: at **0.2** a park's crowns write about as many as
 * its leaves do in summer, where at 0.06 they wrote half as many again for a
 * haze nobody could tell apart.
 */
export const TWIG_LEAST = 0.2;

/** The leaf-sized piece of a crown that is up or down as one, in metres of the tree's own size. */
export const LEAF_PIECE = 0.06;

/**
 * `oylBare`, the share of a route's leaves that are down, and the share of ONE
 * tree's: the tree at `(x, z)` is a little earlier or later than the next, and
 * every tree is whole at 0 and bare at 1.
 */
export const BARE_COMMON_GLSL = /* glsl */ `
uniform float oylBare;
float oylBareAt(float x, float z, float bare) {
  float early = fract(sin(dot(vec3(floor(x * 10.0), floor(z * 10.0), 0.0), vec3(39.3468, 11.1352, 0.0))) * 43758.5453);
  return max(0.0, min(1.0, bare * 1.4 - 0.4 * early));
}
`;

/** When the piece of a crown at `place`, `piece` across, falls: once the share down is past this. */
export const LEAF_FALL_GLSL = /* glsl */ `
float oylLeafFalls(vec3 place, float piece) {
  return fract(sin(dot(vec3(floor(place.x / piece), floor(place.y / piece), floor(place.z / piece)), vec3(12.9898, 78.233, 37.719))) * 43758.5453);
}
`;

/**
 * The share of a crown's leaf cards that are drawn as twigs once every leaf is
 * down: **0.35**. A leaf hides the leaves behind it and a twig does not, so a
 * bare crown drawn from every card shades far more of them than a leafy one. At
 * 0.35 a park's bare crowns write no more pixels than its leafy ones, at each
 * of the three places #4860 was measured; at 0.5 one of the three wrote 10 % more.
 */
export const TWIG_CARDS = 0.35;

/** How many of a crown's `count` indices are drawn with `bare` of its leaves down: whole triangles. */
export function crownDrawn(count: number, bare: number): number {
  return Math.round((count / 3) * (1 - (1 - TWIG_CARDS) * bare)) * 3;
}

/** More triangles than any crown has, and few enough that a hash times it is still exact. */
const TRIANGLES_AT_MOST = 2 ** 21;

/**
 * Puts a crown's triangles last in its index, card by card in an order drawn
 * from a hash, so that a shorter run of the index is a thinner crown all over
 * and no branch is stripped. In place. Answers where the crown starts.
 *
 * Every broadleaf's is put in order behind the loading screen, a mesh at a
 * time (#4886, `three-renderer.ts` §`readyCrown`), so it is written for speed.
 */
export function cardsLast(
  indices: Uint16Array | Uint32Array,
  isLeaf: (vertex: number) => boolean,
): number {
  const count = indices.length / 3;
  let last = 0;
  for (let at = 0; at < indices.length; at += 1) last = Math.max(last, indices[at] as number);
  // The lowest vertex each vertex is joined to by its card's triangles.
  const card = new Uint32Array(last + 1);
  for (let vertex = 0; vertex <= last; vertex += 1) card[vertex] = vertex;
  const cardOf = (vertex: number): number => {
    let at = vertex;
    for (let next = card[at] as number; next !== at; next = card[at] as number) {
      card[at] = card[next] as number;
      at = next;
    }
    return at;
  };
  const leaves = new Uint32Array(count);
  const ordered = indices.slice();
  const put = (from: number, to: number): void => {
    ordered[to] = indices[from] as number;
    ordered[to + 1] = indices[from + 1] as number;
    ordered[to + 2] = indices[from + 2] as number;
  };
  let start = 0;
  let cards = 0;
  for (let first = 0; first < indices.length; first += 3) {
    if (!isLeaf(indices[first] as number)) {
      put(first, start);
      start += 3;
      continue;
    }
    leaves[cards] = first;
    cards += 1;
    const a = cardOf(indices[first] as number);
    const b = cardOf(indices[first + 1] as number);
    const c = cardOf(indices[first + 2] as number);
    const lowest = Math.min(a, b, c);
    card[a] = lowest;
    card[b] = lowest;
    card[c] = lowest;
  }
  // By its card's hash, and in the order they came where that is one card's: a
  // number holds both, 32 bits of the one over 21 of the other, and a list of
  // numbers is sorted without asking a function about any two of them.
  const places = new Float64Array(cards);
  for (let at = 0; at < cards; at += 1) {
    const root = cardOf(indices[leaves[at] as number] as number);
    places[at] = (Math.imul(root + 1, 0x9e3779b1) >>> 0) * TRIANGLES_AT_MOST + at;
  }
  places.sort();
  for (let at = 0; at < cards; at += 1) {
    put(leaves[(places[at] as number) % TRIANGLES_AT_MOST] as number, start + at * 3);
  }
  indices.set(ordered);
  return start;
}

/** How many sides a crown is put in order from. @see crownFromSides */
export const CROWN_SIDES = 4;

/**
 * Which side of a tree `(x, z)` is on, both measured from its trunk and along
 * its OWN axes: a quarter turn each, the first about `+x`, the next about `+z`.
 */
export function crownSide(x: number, z: number): number {
  if (Math.abs(x) >= Math.abs(z)) return x >= 0 ? 0 : 2;
  return z >= 0 ? 1 : 3;
}

/**
 * A crown in LEAF, put in order from each of its {@link CROWN_SIDES} sides —
 * #4931: the leaf triangles whose middle is furthest out on that side first,
 * then the wood. Drawn from the side it is seen from, a leaf is written before
 * the leaves it hides, which the depth test then refuses before they are
 * shaded; in the order the files hold them, most of a crown was shaded and
 * then painted over. The same triangles whichever side it is, so the picture is
 * the same.
 *
 * Three numbers a vertex in `positions`. At load, for {@link cardsLast}'s
 * reason, and so written as it is: the place and the triangle in one number.
 */
export function crownFromSides(
  indices: Uint16Array | Uint32Array,
  isLeaf: (vertex: number) => boolean,
  positions: ArrayLike<number>,
): readonly (Uint16Array | Uint32Array)[] {
  const leaves: number[] = [];
  const wood: number[] = [];
  for (let first = 0; first < indices.length; first += 3) {
    (isLeaf(indices[first] as number) ? leaves : wood).push(first);
  }
  const along = (first: number, axis: 0 | 2): number =>
    (positions[(indices[first] as number) * 3 + axis] as number) +
    (positions[(indices[first + 1] as number) * 3 + axis] as number) +
    (positions[(indices[first + 2] as number) * 3 + axis] as number);
  let span = 0;
  for (const first of leaves) {
    span = Math.max(span, Math.abs(along(first, 0)), Math.abs(along(first, 2)));
  }
  const places = new Float64Array(leaves.length);
  return Array.from({ length: CROWN_SIDES }, (_, side) => {
    const axis = side % 2 === 0 ? 0 : 2;
    const outward = side < 2 ? 1 : -1;
    leaves.forEach((first, at) => {
      // 0 at the outermost, and a whole number, so that the triangle fits under it.
      const inward = Math.round((1 - (outward * along(first, axis)) / (span || 1)) * 2 ** 20);
      places[at] = inward * TRIANGLES_AT_MOST + at;
    });
    places.sort();
    const ordered = indices.slice();
    let to = 0;
    const put = (first: number): void => {
      ordered[to] = indices[first] as number;
      ordered[to + 1] = indices[first + 1] as number;
      ordered[to + 2] = indices[first + 2] as number;
      to += 3;
    };
    for (const place of places) put(leaves[place % TRIANGLES_AT_MOST] as number);
    for (const first of wood) put(first);
    return ordered;
  });
}

/** The share of a crown's baked occlusion that was its leaves' own, and goes with them. */
export const LEAF_SHADE = 0.7;

/** The light the distant picture is drawn in, since its atlas holds none: matched to the meshes. */
export const BARE_SKY: Linear = [0.56, 0.62, 0.7];

/**
 * How much of the light a bare crown stops, of what a leafy one does: **0.4**.
 * A broadleaf's twigs and limbs stop about that much of a winter sun.
 */
export const BARE_SHADE = 0.4;

/** How much of the light a broadleaf's crown stops with `bare` of its leaves down, 0 to 1. */
export function shadeOfBare(bare: number): number {
  return 1 + (BARE_SHADE - 1) * bare;
}

/**
 * How far from full leaf, or from bare, a route's trees may be for its STORED
 * light to be drawn: a quarter of the leaves. @see lightTreesOf
 */
export const STORED_LIGHT_BARE = 0.25;

/**
 * Which of a built-in route's two sets of stored light its trees are lit by
 * with `bare` of their leaves down — #4846 — or `undefined` while the leaves
 * are coming or going. `light:bake` works out one set for crowns in leaf and
 * one for bare ones, and nothing between: a blend of the two would be light
 * under trees that never stood. The device's own shade, which thins with the
 * crowns, is drawn then.
 */
export function lightTreesOf(bare: number): LightTrees | undefined {
  if (bare <= STORED_LIGHT_BARE) return 'leaf';
  return bare >= 1 - STORED_LIGHT_BARE ? 'bare' : undefined;
}
