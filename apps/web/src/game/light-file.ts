// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **A built-in route's light, as it is stored** — #4641, ADR 0118: the shade
 * and the one bounce Blender worked out over the route
 * (`apps/web/tools/light/`), in the files a ride reads a stretch at a time.
 * Pure: no `three`, no fetch and no clock. `stored-light.ts` chooses what a
 * ride holds and `three-renderer.ts` §`StoredWindow` draws with it.
 *
 * ## One block, one file
 *
 * The land beside the road is cut into {@link LIGHT_SQUARE_METRES} squares of
 * the route's own local frame, and {@link LIGHT_BLOCK_SQUARES} by as many of
 * those are one file. A square is where it is and not how far along the route
 * it is, so a road that passes twice, or a loop's start and finish, reads one
 * square both times and has nothing to join.
 *
 * ## What a square holds
 *
 * {@link LIGHT_PLANES}: whole numbers of a few levels each, packed as the
 * difference from the sample before, the whole file squeezed with gzip. What
 * a file does not hold — because light was not worked out there — is open
 * ground. And what stood there when the light was worked out, as far as a
 * ride needs it to notice another scene (`light-witness.ts`): a mark in the
 * cell of each plant and house, and one number a square for its buildings.
 * No outline, no name and no identifier (ADR 0118 D-1).
 *
 * ## Untrusted bytes
 *
 * A file is read with its lengths checked against what its own header must
 * come to before a byte of it is used, and {@link readStoredBlock} stops letting
 * one out at the most a block can be. A file that is not one answers `undefined`, and
 * the ride draws the light it works out itself.
 */

/** One block's file. */
export interface StoredBlockEntry {
  /** The block's place: its corner over a block's side. */
  readonly bx: number;
  readonly bz: number;
  /** The file's length, bytes. */
  readonly bytes: number;
  /** The first of its SHA-256, which is in its name: a file worked out again is another file. */
  readonly digest: string;
}

/** A block's file, from the app's own root. */
export function lightBlockUrl(route: string, entry: StoredBlockEntry, base = '/'): string {
  return `${base}light/${route}/${String(entry.bx)}_${String(entry.bz)}.${entry.digest}.light`;
}

/**
 * The two sets a route's light may come in — #4846: worked out with its trees
 * in leaf, and with the ones that shed them bare. From the same planting and
 * the same buildings, by one run of `light:bake`.
 */
export const LIGHT_TREES = ['leaf', 'bare'] as const;

/** Which trees a set was worked out under. @see bare-trees.ts §lightTreesOf */
export type LightTrees = (typeof LIGHT_TREES)[number];

/**
 * What the index of one set of a route's light says — `light-index.ts` reads one. Here, and not
 * there: that module reads the store's route ids, and nothing the scene is
 * drawn by may reach the store (#1645, #1808).
 */
export interface StoredIndex {
  readonly route: string;
  readonly trees: LightTrees;
  /** The direction toward the sun the light was worked out for: the clear day's, in every season. */
  readonly sun: { readonly x: number; readonly y: number; readonly z: number };
  readonly blocks: readonly StoredBlockEntry[];
}

/** The side of a square, metres. */
export const LIGHT_SQUARE_METRES = 64;

/** How many squares a block is across. */
export const LIGHT_BLOCK_SQUARES = 8;

/** Which layout a file is written in. A file of another is not read. */
export const LIGHT_FILE_VERSION = 2;

/** The first four bytes of a file: `OYLT`. */
const MAGIC = 0x544c594f;

/** The most a bounce is stored as: a quarter of the light on open ground. */
export const LIGHT_BOUNCE_FULL = 0.25;

/** The heights above the ground the sun's shade is stored at for what stands there, metres. */
export const LIGHT_AIR_HEIGHTS_METRES = [1, 5, 11, 22] as const;

/** The heights the sky's shade is stored at, metres. */
export const LIGHT_COVER_HEIGHTS_METRES = [1.5, 8] as const;

/** The ground's height is stored in these steps, metres. */
export const LIGHT_FLOOR_STEP_METRES = 0.1;

/** How a plane of a square is laid out. */
export interface StoredPlaneLayout {
  /** Samples a side. */
  readonly side: number;
  /** The highest number a sample is stored as; 0 is none. */
  readonly levels: number;
}

/**
 * A square's planes, in the order a file holds them.
 *
 * `sun` is on the ground, a sample a metre. `canopy`, `walls` and `bounce`
 * change slowly and have one every two metres, **on the square's own edges as
 * well**, so a square can be drawn out finer without the square beside it and
 * the two agree where they meet. The `air` planes are what stands on the
 * ground reads, a sample every four metres. `witness` has a mark for each two
 * metres that a plant, or a house a frame places, stood in when the light was
 * worked out (`light-witness.ts` §`standingMark`); a building of the map is in
 * {@link StoredSquare.buildings} and never here. @see stored-light.ts §agreement
 */
export const LIGHT_PLANES = {
  sun: { side: 64, levels: 15 },
  canopy: { side: 33, levels: 31 },
  walls: { side: 33, levels: 31 },
  bounce: { side: 33, levels: 31 },
  air0: { side: 16, levels: 15 },
  air1: { side: 16, levels: 15 },
  air2: { side: 16, levels: 15 },
  air3: { side: 16, levels: 15 },
  coverLow: { side: 16, levels: 31 },
  coverHigh: { side: 16, levels: 31 },
  floorLight: { side: 16, levels: 31 },
  witness: { side: 32, levels: 255 },
} as const satisfies Record<string, StoredPlaneLayout>;

export type StoredPlaneName = keyof typeof LIGHT_PLANES;
export const LIGHT_PLANE_NAMES = Object.keys(LIGHT_PLANES) as readonly StoredPlaneName[];

/** Samples a side of the ground's height. */
export const LIGHT_FLOOR_SIDE = 16;

/** One square's light. */
export interface StoredSquare {
  /** Which square: its corner over {@link LIGHT_SQUARE_METRES}. */
  readonly ix: number;
  readonly iz: number;
  /** The mark of the mapped buildings that shade it, 16 bits: `light-witness.ts` §`buildingsMark`. */
  readonly buildings: number;
  readonly planes: Readonly<Record<StoredPlaneName, Uint8Array>>;
  /** The ground's height at the `air` planes' samples, in {@link LIGHT_FLOOR_STEP_METRES} steps. */
  readonly floor: Int16Array;
}

/** A square's own bytes in a file, its place and its buildings' mark aside. */
const SQUARE_BYTES =
  LIGHT_PLANE_NAMES.reduce((sum, name) => sum + LIGHT_PLANES[name].side ** 2, 0) +
  2 * LIGHT_FLOOR_SIDE ** 2;

const HEADER_BYTES = 8;
/** A square's place in its block, and its buildings' mark. */
const PLACE_BYTES = 4;

/** What a file of `squares` squares comes to once it is let out. */
export function lightBlockBytes(squares: number = LIGHT_BLOCK_SQUARES ** 2): number {
  return HEADER_BYTES + squares * (PLACE_BYTES + SQUARE_BYTES);
}

/** The difference of each sample from the one before it in its row, and of a row's first from the row above. */
function before(at: number, side: number): number {
  return at % side === 0 ? at - side : at - 1;
}

/**
 * A block's squares as a file's bytes, not yet squeezed. `bx`, `bz` name the
 * block, and every square is one of its own.
 *
 * @test-facing no ride writes a file: `tools/light/pack.ts`, which is not
 * shipped, does, and the tests and the browser gate make theirs with it
 */
export function encodeStoredBlock(
  bx: number,
  bz: number,
  squares: readonly StoredSquare[],
): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(lightBlockBytes(squares.length));
  const view = new DataView(bytes.buffer);
  view.setUint32(0, MAGIC, true);
  view.setUint16(4, LIGHT_FILE_VERSION, true);
  view.setUint16(6, squares.length, true);
  let at = HEADER_BYTES;
  for (const { ix, iz, buildings } of squares) {
    const [x, z] = [ix - bx * LIGHT_BLOCK_SQUARES, iz - bz * LIGHT_BLOCK_SQUARES];
    if (x < 0 || z < 0 || x >= LIGHT_BLOCK_SQUARES || z >= LIGHT_BLOCK_SQUARES) {
      throw new Error('light: a square is not one of its block');
    }
    bytes[at] = x;
    bytes[at + 1] = z;
    view.setUint16(at + 2, buildings, true);
    at += PLACE_BYTES;
  }
  // A plane at a time over all the squares: like beside like squeezes smaller.
  for (const name of LIGHT_PLANE_NAMES) {
    const { side } = LIGHT_PLANES[name];
    for (const { planes } of squares) {
      const plane = planes[name];
      for (let i = 0; i < side * side; i += 1) {
        bytes[at + i] = (plane[i] as number) - (plane[before(i, side)] ?? 0);
      }
      at += side * side;
    }
  }
  const cells = LIGHT_FLOOR_SIDE ** 2;
  for (const { floor } of squares) {
    for (let i = 0; i < cells; i += 1) {
      const step = (floor[i] as number) - (floor[before(i, LIGHT_FLOOR_SIDE)] ?? 0);
      bytes[at + i] = step;
      bytes[at + cells + i] = step >> 8;
    }
    at += 2 * cells;
  }
  return bytes;
}

/** One file's squares, each let out the first time it is asked for: a whole block at once is a long task. */
export class StoredBlock {
  readonly #bytes: Uint8Array;
  readonly #count: number;
  /** Which square of the file each place of the block is, by {@link placeOf}. */
  readonly #squares = new Map<number, number>();
  readonly #out = new Map<number, StoredSquare>();

  private constructor(bytes: Uint8Array, places: readonly number[]) {
    this.#bytes = bytes;
    this.#count = places.length;
    places.forEach((place, square) => this.#squares.set(place, square));
  }

  /** The block in a file's bytes, let out — or `undefined` where they are not a file of this layout. */
  static of(bytes: Uint8Array): StoredBlock | undefined {
    if (bytes.length < HEADER_BYTES) return undefined;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const count = view.getUint16(6, true);
    if (
      view.getUint32(0, true) !== MAGIC ||
      view.getUint16(4, true) !== LIGHT_FILE_VERSION ||
      bytes.length !== lightBlockBytes(count)
    ) {
      return undefined;
    }
    const places: number[] = [];
    for (let square = 0; square < count; square += 1) {
      const at = HEADER_BYTES + square * PLACE_BYTES;
      const [x, z] = [bytes[at] as number, bytes[at + 1] as number];
      const place = placeOf(x, z);
      if (x >= LIGHT_BLOCK_SQUARES || z >= LIGHT_BLOCK_SQUARES || places.includes(place)) {
        return undefined;
      }
      places.push(place);
    }
    return new StoredBlock(bytes, places);
  }

  /** The square `(ix, iz)` of the route's frame, which is one of this block's; `undefined` where it holds none. */
  at(ix: number, iz: number): StoredSquare | undefined {
    const place = placeOf(within(ix), within(iz));
    const held = this.#out.get(place);
    if (held !== undefined) return held;
    const square = this.#squares.get(place);
    if (square === undefined) return undefined;
    const out = this.#letOut(ix, iz, square);
    this.#out.set(place, out);
    return out;
  }

  #letOut(ix: number, iz: number, square: number): StoredSquare {
    const bytes = this.#bytes;
    const mark = HEADER_BYTES + square * PLACE_BYTES + 2;
    const buildings = (bytes[mark] as number) | ((bytes[mark + 1] as number) << 8);
    let from = HEADER_BYTES + this.#count * PLACE_BYTES;
    const planes = {} as Record<StoredPlaneName, Uint8Array>;
    for (const name of LIGHT_PLANE_NAMES) {
      const { side, levels } = LIGHT_PLANES[name];
      const cells = side * side;
      const plane = new Uint8Array(cells);
      const at = from + square * cells;
      for (let i = 0; i < cells; i += 1) {
        const value = ((bytes[at + i] as number) + (plane[before(i, side)] ?? 0)) & 0xff;
        // No file this wrote goes past its levels; one that does is not to be brighter than light.
        plane[i] = Math.min(value, levels);
      }
      planes[name] = plane;
      from += cells * this.#count;
    }
    const cells = LIGHT_FLOOR_SIDE ** 2;
    const floor = new Int16Array(cells);
    const at = from + square * 2 * cells;
    for (let i = 0; i < cells; i += 1) {
      const step = (bytes[at + i] as number) | ((bytes[at + cells + i] as number) << 8);
      floor[i] = step + (floor[before(i, LIGHT_FLOOR_SIDE)] ?? 0);
    }
    return { ix, iz, buildings, planes, floor };
  }
}

const within = (at: number): number =>
  at - Math.floor(at / LIGHT_BLOCK_SQUARES) * LIGHT_BLOCK_SQUARES;
const placeOf = (x: number, z: number): number => z * LIGHT_BLOCK_SQUARES + x;

/**
 * The block in a file as it came, still squeezed, or `undefined` where it is
 * not one: longer than a block can be, cut short, or not a file of this
 * layout. Never throws.
 */
export async function readStoredBlock(
  squeezed: Uint8Array<ArrayBuffer>,
): Promise<StoredBlock | undefined> {
  const limit = lightBlockBytes();
  const out = new Uint8Array(limit);
  let total = 0;
  try {
    const reader = new Blob([squeezed])
      .stream()
      .pipeThrough(new DecompressionStream('gzip'))
      .getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (total + value.byteLength > limit) {
        await reader.cancel();
        return undefined;
      }
      out.set(value, total);
      total += value.byteLength;
    }
  } catch {
    return undefined;
  }
  return StoredBlock.of(out.slice(0, total));
}
