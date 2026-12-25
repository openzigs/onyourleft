// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **A built-in route's stored light, as a ride uses it** — #4641, epic #4637.
 * Pure: no `three`, no fetch and no clock. `light-file.ts` says what a file
 * holds; `three-renderer.ts` §`StoredWindow` reads the files and draws.
 *
 * ## A window of squares, each in its own place
 *
 * The {@link LIGHT_WINDOW_SQUARES} by as many squares about the rider are held
 * in three textures. A square lies in a texture where its own place says,
 * modulo the window, and the textures repeat: so a square that comes into
 * reach is written over the one that has gone out of it, nothing else is
 * moved, and two squares that lie together on the ground are smoothed into
 * each other wherever in the texture they are. One square is written a frame
 * at most.
 *
 * ## ⚠️ It is never the only light
 *
 * `shade-window.ts`' window of shade, worked out on the device, is what every
 * other route draws and what this one draws until its files are in, where one
 * is missing, and where what stands is not what the light was worked out
 * for. {@link StoredPlan} says how much of each is drawn, and turns from
 * one to the other over {@link LIGHT_TURN_SECONDS}: never on one frame, and
 * never to a window the device has not baked yet.
 *
 * ## What stands is compared with what stood — #4845
 *
 * `light-witness.ts` has the two marks a file holds of the scene it was worked
 * out from. The map's BUILDINGS are asked of every square as it is written
 * ({@link StoredPlan.covers}): one that is another, or gone, or new, turns the
 * ride to the device's light for as long as any ground it shaded is drawn.
 * They are the ride's planned ones, all known from its first frame, so a
 * building that has yet to be drawn is no other building. PLANTS and the
 * houses a frame places are compared near the rider ({@link agreement}).
 *
 * ⚠️ **It is for the ride to show, and not to be taken as read**: until enough
 * plants have been compared to tell by, the device's light is drawn. A plant
 * is one plant however many looks it is in reach of.
 *
 * A ride begun without its map is never handed the light at all
 * (`GameView.tsx`).
 *
 * ## Which hours and seasons it serves
 *
 * The sun's shade is of the clear day's sun, which stands where it stands in
 * every season (`world.ts` §`sunFor`). Under any other sky the sun is
 * elsewhere (`weather-look.ts`), so its shade is the device's, and the sky's
 * shade and the bounce — which do not ask where the sun is — stay the stored
 * ones, scaled by that sky's own light.
 */

import type { BlobCasters } from './ground-blob';
import { buildingsMark, FIRST_HOUSE_MARK, PLANT_MARK, standingMark } from './light-witness';
import type { MappedBuildings } from './mapped-buildings';
import type { ScatterItem } from './scatter';
import {
  LIGHT_AIR_HEIGHTS_METRES,
  LIGHT_BLOCK_SQUARES,
  LIGHT_BOUNCE_FULL,
  LIGHT_COVER_HEIGHTS_METRES,
  LIGHT_FLOOR_SIDE,
  LIGHT_FLOOR_STEP_METRES,
  LIGHT_PLANES,
  LIGHT_SQUARE_METRES,
  type StoredBlock,
  type StoredBlockEntry,
  type StoredIndex,
  type StoredSquare,
} from './light-file';

/** How many squares the window is across: 512 metres. */
export const LIGHT_WINDOW_SQUARES = 8;

/** The window's side, metres: what the textures repeat by. */
export const LIGHT_WINDOW_METRES = LIGHT_WINDOW_SQUARES * LIGHT_SQUARE_METRES;

/**
 * Between these distances from the rider the stored light is faded to none,
 * metres. The window always reaches {@link LIGHT_WINDOW_METRES} less a square,
 * halved, so what is written over is never what is drawn.
 */
export const LIGHT_NEAR_METRES = [160, 208] as const;

/** A block is asked for this near its edge, metres: half a minute's riding before it is drawn. */
export const LIGHT_LOAD_METRES = 420;

/** And let go of this far from it. */
export const LIGHT_DROP_METRES = 640;

/** How long the turn from one light to the other takes, seconds. */
export const LIGHT_TURN_SECONDS = 2;

/** How near the stored sun the ride's must stand for its shade to be drawn: the cosine of a degree and a half. */
const SAME_SUN = 0.99966;

/** Plants, and the houses a frame places, are compared this far round the rider, metres. */
export const LIGHT_AGREE_METRES = 40;

/** How much of what is planted there must be the same: one plant of four may differ. Below it, the planting is another. */
export const LIGHT_AGREE_SHARE = 0.75;

/** How far the rider rides between two comparisons, metres: as far as between two bakes of the device's window. */
const COMPARE_EVERY_METRES = 24;

/** Fewer plants than this are too few to tell by: they are counted with the others the next comparison finds. */
const LEAST_PLANTS = 4;

interface Place {
  readonly x: number;
  readonly z: number;
}

interface Direction {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/** A square to write into the textures: where in them, in squares, and what. */
export interface StoredWrite {
  readonly column: number;
  readonly row: number;
  /** `undefined` is open ground: a square nothing is stored for, or whose file is not here. */
  readonly square: StoredSquare | undefined;
}

/** A place of the window. */
interface Slot {
  /** Which square it holds. */
  ix: number;
  iz: number;
  /** Whether what is written there is that square's own light. */
  own: boolean;
  /** Whether the buildings that shaded it are the ride's. @see StoredPlan.drawnWith */
  stands: boolean;
}

/** How much of the stored light is drawn, 0 to 1. The rest is the device's. */
export interface StoredShare {
  /** Of the sky's shade and the bounce. */
  readonly sky: number;
  /** Of the sun's shade: never more than {@link StoredShare.sky}. */
  readonly sun: number;
}

const wrapped = (at: number): number =>
  ((at % LIGHT_WINDOW_SQUARES) + LIGHT_WINDOW_SQUARES) % LIGHT_WINDOW_SQUARES;

const blockKey = (bx: number, bz: number): string => `${String(bx)},${String(bz)}`;

/** How far `(x, z)` is from a square of `side` metres whose corner is `(ix, iz)` sides out. */
function away({ x, z }: Place, ix: number, iz: number, side: number): number {
  return Math.hypot(
    Math.max(ix * side - x, 0, x - (ix + 1) * side),
    Math.max(iz * side - z, 0, z - (iz + 1) * side),
  );
}

/**
 * What of a route's stored light a ride holds, and how much of it is drawn.
 */
export class StoredPlan {
  readonly index: StoredIndex;
  readonly #entries = new Map<string, StoredBlockEntry>();
  /** Each block asked for: itself, or `undefined` while it is on its way or where it did not come. */
  readonly #blocks = new Map<string, StoredBlock | undefined>();
  readonly #slots: Slot[] = Array.from({ length: LIGHT_WINDOW_SQUARES ** 2 }, () => ({
    ix: Number.NaN,
    iz: Number.NaN,
    own: false,
    stands: false,
  }));
  #sky = 0;
  #sun = 0;
  /** Whether the planting is the light's own, as far as the ride has shown: not until it has. */
  #agrees = false;
  #comparedAt: Place | undefined;
  /** The plants counted since there were last enough to tell by, and the cells they stand in. */
  #both = 0;
  #either = 0;
  readonly #counted = new Set<string>();
  /** The ride's mapped buildings. @see drawnWith */
  #buildings: MappedBuildings | undefined;

  constructor(index: StoredIndex) {
    this.index = index;
    for (const entry of index.blocks) this.#entries.set(blockKey(entry.bx, entry.bz), entry);
  }

  get share(): StoredShare {
    return { sky: this.#sky, sun: this.#sun };
  }

  /**
   * The mapped buildings the ride stands in, none for a ride with no map: what
   * each square's own are compared with as it is written. Another set is
   * another scene, and every square is written, and compared, again.
   */
  drawnWith(buildings: MappedBuildings | undefined): void {
    if (buildings === this.#buildings) return;
    this.#buildings = buildings;
    for (const slot of this.#slots) slot.ix = Number.NaN;
  }

  /** Whether the buildings that shaded a square are the ride's: open ground has no light to be wrong. */
  #stands(ix: number, iz: number, square: StoredSquare | undefined): boolean {
    if (square === undefined) return true;
    const buildings = this.#buildings;
    const mark = buildings === undefined ? 0 : buildingsMark(buildings, this.index.sun, ix, iz);
    return mark === square.buildings;
  }

  /**
   * The blocks to read now, each named once until it is dropped: those the
   * rider is within {@link LIGHT_LOAD_METRES} of, nearest first. Lets go of
   * those left behind, a failed one among them, which is asked for again if
   * the rider comes back.
   */
  toRead(rider: Place): readonly StoredBlockEntry[] {
    const side = LIGHT_BLOCK_SQUARES * LIGHT_SQUARE_METRES;
    for (const key of this.#blocks.keys()) {
      const { bx, bz } = this.#entries.get(key) as StoredBlockEntry;
      if (away(rider, bx, bz, side) > LIGHT_DROP_METRES) this.#blocks.delete(key);
    }
    const wanted: { entry: StoredBlockEntry; far: number }[] = [];
    for (const [key, entry] of this.#entries) {
      if (this.#blocks.has(key)) continue;
      const far = away(rider, entry.bx, entry.bz, side);
      if (far <= LIGHT_LOAD_METRES) wanted.push({ entry, far });
    }
    wanted.sort((a, b) => a.far - b.far);
    for (const { entry } of wanted) {
      this.#blocks.set(blockKey(entry.bx, entry.bz), undefined);
    }
    return wanted.map(({ entry }) => entry);
  }

  /** What came of reading a block: `undefined` where the file did not come or was not one. */
  read(entry: StoredBlockEntry, block: StoredBlock | undefined): void {
    const key = blockKey(entry.bx, entry.bz);
    // Not one left behind while it was on its way.
    if (this.#blocks.has(key)) this.#blocks.set(key, block);
  }

  /** The square at a place, `undefined` for open ground, and whether that is known. */
  #at(
    ix: number,
    iz: number,
  ): { readonly own: boolean; readonly square: StoredSquare | undefined } {
    const key = blockKey(
      Math.floor(ix / LIGHT_BLOCK_SQUARES),
      Math.floor(iz / LIGHT_BLOCK_SQUARES),
    );
    return { own: this.#known(ix, iz), square: this.#blocks.get(key)?.at(ix, iz) };
  }

  /** Whether a square's own light is here to be written: that it is open ground is its own light. */
  #known(ix: number, iz: number): boolean {
    const key = blockKey(
      Math.floor(ix / LIGHT_BLOCK_SQUARES),
      Math.floor(iz / LIGHT_BLOCK_SQUARES),
    );
    return !this.#entries.has(key) || this.#blocks.get(key) !== undefined;
  }

  /** The next square to write into the textures for a rider at `rider`, nearest first, if any. */
  toWrite(rider: Place): StoredWrite | undefined {
    const first = (at: number): number =>
      Math.floor(at / LIGHT_SQUARE_METRES - (LIGHT_WINDOW_SQUARES - 1) / 2);
    const [left, near] = [first(rider.x), first(rider.z)];
    let best: { far: number; ix: number; iz: number } | undefined;
    for (let iz = near; iz < near + LIGHT_WINDOW_SQUARES; iz += 1) {
      for (let ix = left; ix < left + LIGHT_WINDOW_SQUARES; ix += 1) {
        const slot = this.#slot(ix, iz);
        // Written, and as open ground only if there is still no more to say.
        if (slot.ix === ix && slot.iz === iz && (slot.own || !this.#known(ix, iz))) continue;
        const far = away(rider, ix, iz, LIGHT_SQUARE_METRES);
        if (best === undefined || far < best.far) best = { far, ix, iz };
      }
    }
    if (best === undefined) return undefined;
    const { ix, iz } = best;
    const { own, square } = this.#at(ix, iz);
    Object.assign(this.#slot(ix, iz), { ix, iz, own, stands: this.#stands(ix, iz, square) });
    return { column: wrapped(ix), row: wrapped(iz), square };
  }

  #slot(ix: number, iz: number): Slot {
    return this.#slots[wrapped(iz) * LIGHT_WINDOW_SQUARES + wrapped(ix)] as Slot;
  }

  /**
   * Whether every square that is drawn from at `rider` is written, is its own
   * light, and was shaded by the buildings the ride stands in.
   */
  covers(rider: Place): boolean {
    const reach = LIGHT_NEAR_METRES[1];
    const at = (metres: number): number => Math.floor(metres / LIGHT_SQUARE_METRES);
    for (let iz = at(rider.z - reach); iz <= at(rider.z + reach); iz += 1) {
      for (let ix = at(rider.x - reach); ix <= at(rider.x + reach); ix += 1) {
        if (away(rider, ix, iz, LIGHT_SQUARE_METRES) >= reach) continue;
        const slot = this.#slot(ix, iz);
        if (slot.ix !== ix || slot.iz !== iz || !slot.own || !slot.stands) return false;
      }
    }
    return true;
  }

  /** Whether what stands should be compared at `rider`: at the first look, and as often as the device bakes. */
  compareDue(rider: Place): boolean {
    if (!this.covers(rider)) return false;
    const last = this.#comparedAt;
    return (
      last === undefined || Math.hypot(rider.x - last.x, rider.z - last.z) >= COMPARE_EVERY_METRES
    );
  }

  /**
   * Compares the plants the ride is drawing, and the houses among its frame's
   * `items`, with the ones the light was worked out for. Another planting is
   * another scene, whose shade would fall where nothing stands: {@link step}
   * turns to the device's light. So is one house that is another.
   *
   * Where too few plants stand to tell by, the answer waits for more: they are
   * counted with the next comparison's, so a sparse stretch is told by too.
   * Two looks overlap, and a plant in both is counted in the first alone.
   */
  compare(rider: Place, plants: BlobCasters, items: readonly ScatterItem[]): void {
    this.#comparedAt = { x: rider.x, z: rider.z };
    const seen = agreement(
      rider,
      plants,
      items,
      (ix, iz) => this.#at(ix, iz).square,
      this.#counted,
    );
    this.#both += seen.both;
    this.#either += seen.either;
    if (seen.houses && this.#either < LEAST_PLANTS) return;
    this.#agrees = seen.houses && this.#both >= LIGHT_AGREE_SHARE * this.#either;
    this.#both = 0;
    this.#either = 0;
    this.#counted.clear();
  }

  /**
   * A frame's turn toward the light that should be drawn, `seconds` after the
   * last. `device` is whether the device's own window is baked for this rider
   * and this sun: until it is, nothing turns toward it.
   */
  step(rider: Place, sun: Direction, device: boolean, seconds: number): StoredShare {
    const sky = this.#agrees && this.covers(rider);
    const { x, y, z } = this.index.sun;
    const same = sun.x * x + sun.y * y + sun.z * z >= SAME_SUN * Math.hypot(sun.x, sun.y, sun.z);
    this.#sky = turned(this.#sky, sky, device, seconds);
    this.#sun = Math.min(this.#sky, turned(this.#sun, sky && same, device, seconds));
    return this.share;
  }

  /** Whether the device's own window is drawn, in any part, or is about to be. */
  needsDevice(rider: Place, sun: Direction): boolean {
    if (this.#sun < 1) return true;
    const { x, y, z } = this.index.sun;
    const same = sun.x * x + sun.y * y + sun.z * z >= SAME_SUN * Math.hypot(sun.x, sun.y, sun.z);
    return !same || !this.#agrees || !this.covers(rider);
  }
}

function turned(share: number, on: boolean, device: boolean, seconds: number): number {
  if (!on && !device) return share;
  const step = seconds / LIGHT_TURN_SECONDS;
  return on ? Math.min(1, share + step) : Math.max(0, share - step);
}

/** What {@link agreement} saw. */
export interface Agreement {
  /** The places that have a plant in the ride and in the light's scene, and those that have one in either. */
  readonly both: number;
  readonly either: number;
  /** Whether every house a frame places is the light's own: none gone, new, or another. */
  readonly houses: boolean;
}

/**
 * What stands within {@link LIGHT_AGREE_METRES} of `rider`, the ride's `plants`
 * and the houses among its frame's `items`, against the stored squares. A
 * plant in a cell of `counted` is left out, and the cells of the others are
 * added to it.
 */
export function agreement(
  rider: Place,
  plants: BlobCasters,
  items: readonly ScatterItem[],
  squareAt: (ix: number, iz: number) => StoredSquare | undefined,
  counted = new Set<string>(),
): Agreement {
  const { side } = LIGHT_PLANES.witness;
  const cell = LIGHT_SQUARE_METRES / side;
  const drawn = new Map<string, number>();
  const stand = ({ x, z }: Place, mark: number): void => {
    drawn.set(`${String(Math.floor(x / cell))},${String(Math.floor(z / cell))}`, mark);
  };
  for (let at = 0; at < plants.count; at += 1) stand(plants.casters[at] as Place, PLANT_MARK);
  // After the plants, as `tools/light/pack.ts` writes them: a house is what its cell says.
  for (const item of items) {
    const mark = standingMark(item);
    if (mark !== undefined) stand(item, mark);
  }
  let both = 0;
  let either = 0;
  let houses = true;
  const from = (at: number): number => Math.ceil((at - LIGHT_AGREE_METRES) / cell - 0.5);
  const to = (at: number): number => Math.floor((at + LIGHT_AGREE_METRES) / cell - 0.5);
  for (let row = from(rider.z); row <= to(rider.z); row += 1) {
    for (let column = from(rider.x); column <= to(rider.x); column += 1) {
      const far = Math.hypot((column + 0.5) * cell - rider.x, (row + 0.5) * cell - rider.z);
      if (far > LIGHT_AGREE_METRES) continue;
      const [ix, iz] = [Math.floor(column / side), Math.floor(row / side)];
      const marks = squareAt(ix, iz)?.planes.witness;
      const stored = marks?.[(row - iz * side) * side + (column - ix * side)] ?? 0;
      const key = `${String(column)},${String(row)}`;
      const here = drawn.get(key) ?? 0;
      if (Math.max(stored, here) >= FIRST_HOUSE_MARK) {
        if (stored !== here) houses = false;
        continue;
      }
      if (stored + here === 0 || counted.has(key)) continue;
      counted.add(key);
      either += 1;
      if (stored * here > 0) both += 1;
    }
  }
  return { both, either, houses };
}

/* ============================================================================
 * THE TEXTURES
 * ========================================================================== */

/** Texels a side of a square in the texture the ground reads. */
export const LIGHT_GROUND_TEXELS = LIGHT_PLANES.sun.side;

/** Texels a side of a square in the two textures what stands on it reads. */
export const LIGHT_AIR_TEXELS = LIGHT_FLOOR_SIDE;

/** The value of an edge plane at a ground texel's middle, 0 to 1. */
function between(plane: Uint8Array, column: number, row: number): number {
  const { side, levels } = LIGHT_PLANES.canopy;
  const step = (side - 1) / LIGHT_GROUND_TEXELS;
  const [x, z] = [(column + 0.5) * step, (row + 0.5) * step];
  const [left, near] = [Math.floor(x), Math.floor(z)];
  const [u, v] = [x - left, z - near];
  const at = (c: number, r: number): number => plane[r * side + c] as number;
  const above = at(left, near) * (1 - u) + at(left + 1, near) * u;
  const below = at(left, near + 1) * (1 - u) + at(left + 1, near + 1) * u;
  return (above * (1 - v) + below * v) / levels;
}

/**
 * A square as the ground's texture holds it, into `into`, four bytes a texel:
 * the sun's shade, the leaves overhead, the walls beside and the bounce.
 */
export function groundTexels(square: StoredSquare | undefined, into: Uint8Array): void {
  into.fill(0);
  if (square === undefined) return;
  const { sun, canopy, walls, bounce } = square.planes;
  for (let row = 0; row < LIGHT_GROUND_TEXELS; row += 1) {
    for (let column = 0; column < LIGHT_GROUND_TEXELS; column += 1) {
      const at = row * LIGHT_GROUND_TEXELS + column;
      into[at * 4] = Math.round(((sun[at] as number) / LIGHT_PLANES.sun.levels) * 255);
      into[at * 4 + 1] = Math.round(between(canopy, column, row) * 255);
      into[at * 4 + 2] = Math.round(between(walls, column, row) * 255);
      into[at * 4 + 3] = Math.round(between(bounce, column, row) * 255);
    }
  }
}

/** A square as the air's texture holds it, into `into`: the sun's shade at each height, a byte each. */
export function airTexels(square: StoredSquare | undefined, into: Uint8Array): void {
  into.fill(0);
  if (square === undefined) return;
  const planes = [
    square.planes.air0,
    square.planes.air1,
    square.planes.air2,
    square.planes.air3,
  ] as const;
  planes.forEach((plane, channel) => {
    for (let at = 0; at < plane.length; at += 1) {
      into[at * 4 + channel] = Math.round(((plane[at] as number) / LIGHT_PLANES.air0.levels) * 255);
    }
  });
}

/**
 * A square as the last texture holds it, into `into`, four numbers a texel:
 * how high the ground is, how much sky is covered low down and higher up, and
 * how much of an open field's light the ground there has LOST.
 */
export function coverTexels(square: StoredSquare | undefined, into: Float32Array): void {
  into.fill(0);
  if (square === undefined) return;
  const { coverLow, coverHigh, floorLight } = square.planes;
  for (let at = 0; at < square.floor.length; at += 1) {
    into[at * 4] = (square.floor[at] as number) * LIGHT_FLOOR_STEP_METRES;
    into[at * 4 + 1] = (coverLow[at] as number) / LIGHT_PLANES.coverLow.levels;
    into[at * 4 + 2] = (coverHigh[at] as number) / LIGHT_PLANES.coverHigh.levels;
    into[at * 4 + 3] = (floorLight[at] as number) / LIGHT_PLANES.floorLight.levels;
  }
}

/**
 * What the three textures hold on the GPU while a ride has stored light,
 * bytes: a byte a channel for the first two, a half float for the last, no
 * mipmaps. 1 245 184. Counted against `realistic-budget.ts`
 * §`REALISTIC_TEXTURE_MEMORY_BYTES`.
 *
 * @test-facing `realistic-budget.test.ts` counts it in the realistic world's
 * texture memory; the renderer makes the textures this counts and reads no total
 */
export function storedLightBytes(): number {
  const ground = (LIGHT_WINDOW_SQUARES * LIGHT_GROUND_TEXELS) ** 2;
  const air = (LIGHT_WINDOW_SQUARES * LIGHT_AIR_TEXELS) ** 2;
  return ground * 4 + air * 4 + air * 8;
}

/* ============================================================================
 * WHAT A PLACE'S LIGHT IS, FOR THE SHADERS
 * ========================================================================== */

/** Above the highest stored height, shade is gone by this many metres up. */
export const LIGHT_AIR_TOP_METRES = 44;

/** How much of the sky's light a thing wholly under cover keeps: about what the ground under leaves does. */
export const LIGHT_COVER_SKY = 0.5;

/** How much of the ground's light a thing over ground in full shade keeps. */
export const LIGHT_FLOOR_KEEPS = 0.35;

/** The colour a bounce is given: off leaves, and off walls. Each has a luminance of one. */
export const LIGHT_LEAF_BOUNCE = [0.78, 1.14, 0.38] as const;
export const LIGHT_WALL_BOUNCE = [1.1, 0.99, 0.84] as const;

const glsl = (value: number): string => (Number.isInteger(value) ? value.toFixed(1) : `${value}`);

/** What every program that reads the stored light declares. */
export const LIGHT_UNIFORMS_GLSL = `uniform vec2 oylStoredShare;
uniform vec2 oylStoredRider;`;

/** How much of the stored light is drawn at a place `far` metres from the rider. */
export const LIGHT_NEAR_GLSL = `float oylStoredNear( float far ) {
	return 1.0 - smoothstep( ${glsl(LIGHT_NEAR_METRES[0])}, ${glsl(LIGHT_NEAR_METRES[1])}, far );
}`;

const [H0, H1, H2, H3] = LIGHT_AIR_HEIGHTS_METRES;
const [C0, C1] = LIGHT_COVER_HEIGHTS_METRES;

/** The shader's arithmetic for {@link shadeUp} and {@link coverUp}. */
export const LIGHT_UP_GLSL = `float oylStoredShadeUp( vec4 shade, float up ) {
	float held = mix( shade.x, shade.y, clamp( ( up - ${glsl(H0)} ) / ${glsl(H1 - H0)}, 0.0, 1.0 ) );
	held = mix( held, shade.z, clamp( ( up - ${glsl(H1)} ) / ${glsl(H2 - H1)}, 0.0, 1.0 ) );
	held = mix( held, shade.w, clamp( ( up - ${glsl(H2)} ) / ${glsl(H3 - H2)}, 0.0, 1.0 ) );
	return held * ( 1.0 - clamp( ( up - ${glsl(H3)} ) / ${glsl(LIGHT_AIR_TOP_METRES - H3)}, 0.0, 1.0 ) );
}
float oylStoredCoverUp( float low, float high, float up ) {
	float held = mix( low, high, clamp( ( up - ${glsl(C0)} ) / ${glsl(C1 - C0)}, 0.0, 1.0 ) );
	return held * ( 1.0 - clamp( ( up - ${glsl(H3)} ) / ${glsl(LIGHT_AIR_TOP_METRES - H3)}, 0.0, 1.0 ) );
}
float oylStoredIndirect( float cover, float lost, float upward ) {
	float sky = 1.0 - ${glsl(1 - LIGHT_COVER_SKY)} * cover;
	float ground = 1.0 - ${glsl(1 - LIGHT_FLOOR_KEEPS)} * lost;
	return mix( ground, sky, 0.5 + 0.5 * upward );
}`;

/**
 * **How shaded a place is, for anything that stands on the ground** — the one
 * function trees, buildings, people and riders ask: `x` is what the sun's
 * light is multiplied by and `y` what the light from all round is, for a
 * surface at `world` facing `upward` (1 up, −1 down). One and one wherever no
 * stored light is drawn, so a program that asks is lit as it always was on
 * every other route.
 *
 * Asked in a vertex shader: two reads, both skipped where the share is none.
 * `oylShadeLit` and `oylShadeShare` are `shade-window.ts`' own, so that a
 * thing's shade is as deep, and goes with the weather, as the ground's does.
 *
 * `oylStoredHeld` is what the two reads found, for a program that puts the sky
 * and the ground's light on by itself — a rider's, #4644, `rider-light.ts`:
 * `x` the sun's shade and `w` how much of the rest is drawn, both with the
 * share and the distance in them, `y` the sky covered and `z` the light the
 * ground there has lost.
 */
export const LIGHT_PLACE_GLSL = `uniform sampler2D oylStoredAir;
uniform sampler2D oylStoredCover;
${LIGHT_NEAR_GLSL}
${LIGHT_UP_GLSL}
vec4 oylStoredHeld( vec3 world ) {
	float near = oylStoredShare.x > 0.0 ? oylStoredNear( distance( world.xz, oylStoredRider ) ) : 0.0;
	if ( near <= 0.0 ) return vec4( 0.0 );
	vec2 uv = world.xz * ${glsl(1 / LIGHT_WINDOW_METRES)};
	vec4 cover = textureLod( oylStoredCover, uv, 0.0 );
	float up = world.y - cover.x;
	float shade = oylStoredShadeUp( textureLod( oylStoredAir, uv, 0.0 ), up ) * near * oylStoredShare.y;
	return vec4( shade, oylStoredCoverUp( cover.y, cover.z, up ), cover.w, near * oylStoredShare.x );
}
vec2 oylStoredAt( vec3 world, float upward ) {
	vec4 held = oylStoredHeld( world );
	if ( held.w <= 0.0 ) return vec2( 1.0 );
	return vec2( oylShadeLit( held.x, 0.5, oylShadeShare ), mix( 1.0, oylStoredIndirect( held.y, held.z, upward ), held.w ) );
}`;

/**
 * {@link LIGHT_UP_GLSL}'s first function.
 *
 * @test-facing `stored-light.test.ts` holds the GLSL to it
 */
export function shadeUp(shade: readonly number[], up: number): number {
  const [a, b, c, d] = shade as readonly [number, number, number, number];
  const over = (from: number, to: number): number =>
    Math.min(1, Math.max(0, (up - from) / (to - from)));
  let held = a + (b - a) * over(H0, H1);
  held += (c - held) * over(H1, H2);
  held += (d - held) * over(H2, H3);
  return held * (1 - over(H3, LIGHT_AIR_TOP_METRES));
}

/**
 * {@link LIGHT_UP_GLSL}'s last function.
 *
 * @test-facing `stored-light.test.ts` holds the GLSL to it
 */
export function indirectLight(cover: number, lost: number, upward: number): number {
  const sky = 1 - (1 - LIGHT_COVER_SKY) * cover;
  const ground = 1 - (1 - LIGHT_FLOOR_KEEPS) * lost;
  return ground + (sky - ground) * (0.5 + 0.5 * upward);
}

const triple = (each: readonly number[]): string => `vec3( ${each.map(glsl).join(', ')} )`;

/** What the ground's programs declare beside `shade-window.ts` §`SHADE_RECEIVER_GLSL`. */
export const LIGHT_GROUND_GLSL = `uniform sampler2D oylStoredGround;
${LIGHT_NEAR_GLSL}
vec3 oylStoredBounce( float bounce, float canopy, float walls ) {
	return bounce * ${glsl(LIGHT_BOUNCE_FULL)} * mix( ${triple(LIGHT_WALL_BOUNCE)}, ${triple(LIGHT_LEAF_BOUNCE)}, canopy / max( canopy + walls, 0.001 ) );
}`;

/**
 * The ground's one read of the stored light, between the device's two and what
 * is done with them: `oylShade` and `oylCover` become as much of the stored as
 * is drawn, and `oylBounced` is what comes back off the walls and the leaves.
 *
 * The bounce is a share of the light on open ground in the same place, which
 * is what three has summed before any shade is taken from it. So it is as
 * bright and as warm as the hour and the weather make that light, and no hour
 * needs a number of its own.
 */
export const LIGHT_GROUND_SAMPLE_GLSL = `	vec3 oylBounced = vec3( 0.0 );
	if ( oylStoredShare.x > 0.0 ) {
		vec4 oylStored = textureLod( oylStoredGround, vOylShadeWorld.xz * ${glsl(1 / LIGHT_WINDOW_METRES)}, 0.0 ) * oylStoredNear( distance( vOylShadeWorld.xz, oylStoredRider ) );
		oylShade = mix( oylShade, oylStored.r, oylStoredShare.y );
		oylCover = mix( oylCover, oylStored.gb, oylStoredShare.x );
		oylBounced = ( reflectedLight.directDiffuse + reflectedLight.indirectDiffuse ) * oylStoredBounce( oylStored.a * oylStoredShare.x, oylStored.g, oylStored.b );
	}`;

/**
 * {@link LIGHT_GROUND_GLSL}'s arithmetic.
 *
 * @test-facing `stored-light.test.ts` holds the GLSL to it
 */
export function lightBounce(bounce: number, canopy: number, walls: number): readonly number[] {
  const leaves = canopy / Math.max(canopy + walls, 0.001);
  return LIGHT_WALL_BOUNCE.map(
    (wall, at) =>
      bounce * LIGHT_BOUNCE_FULL * (wall + ((LIGHT_LEAF_BOUNCE[at] as number) - wall) * leaves),
  );
}
