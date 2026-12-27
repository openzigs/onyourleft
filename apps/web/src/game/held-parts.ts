// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **No piece of a building hangs in the air** — #4861.
 *
 * OpenStreetMap maps a building in 3-D as pieces (`building:part`), and a piece
 * with a `min_height` starts that far above the ground: a tower's crown, a set
 * back upper floor, an overhang. `footprint-buildings.ts` keeps or drops each
 * by its own ground, road and size. So on a slope a tower's wide shaft was
 * dropped (`too-steep`) while the small crown mapped on top of it, which has
 * less ground under it, was kept: a block in the sky.
 *
 * ## The rule
 *
 * A piece is **held** ({@link heldParts}), and drawn as mapped, where drawn
 * pieces join it to the ground:
 *
 * - it **stands on** drawn pieces, and they are at least as much of what the
 *   map puts under it as the pieces that were dropped. A crown is not held by
 *   the one lift shaft that is left of its tower;
 * - or it is **fixed to the side** of one that is itself drawn as mapped, as
 *   an overhang is to the wall it comes out of, and the map itself puts
 *   nothing under most of it. Pieces can be fixed to each other in a chain, as
 *   a bridge between two towers is, up to {@link SIDE_REACH_METRES} from the
 *   building that stands on the ground (#4871).
 *
 * A piece that is not held is, from the lowest up:
 *
 * - **brought down** onto what is drawn under it, or to the ground, where it
 *   is at least as tall as the gap: the map gives most of that tower, and the
 *   rest is filled in within the piece's own outline;
 * - **left out** where the gap is taller than the piece. A crown brought down
 *   would be a thin tower that is not there, in place of a building whose
 *   shaft the ride does not draw either.
 *
 * What is brought down holds what is above it, so a tower's crown stays on it.
 * It holds nothing from its side: two halves of one tower, side by side over
 * nothing, would be one on the ground and one in the air (#4871).
 *
 * ⚠️ **Bounded**: a tile is untrusted input, and a ride plans its buildings
 * while it moves, so no step of this may be long whatever the map says. It is
 * put down at each piece, and within one's search at the latest each
 * {@link HELD_WORK_PER_STEP}; the search is pooled at
 * {@link HELD_WORK_PER_PIECE} a piece ({@link Work}). A piece not reached
 * before the pool is spent, one longer than any building ({@link MAX_CELLS}),
 * or one that touches more than {@link MAX_CONTACTS} others, has nothing more
 * found to hold it.
 *
 * Names no coordinate and formats no string (ADR 0004 D).
 */

import type { Ring } from '@onyourleft/map-features';

import { insideRing } from './footprint-grid';
import type { Steps } from './steps';

/** A piece of a building: its outline, and its heights in metres. */
export interface Piece {
  readonly outline: Ring;
  /** The outline's holes. Nothing stands on a courtyard. */
  readonly holes: readonly Ring[];
  /**
   * `foot`, drawn from the ground up; `raised`, drawn from a `min_height`, and
   * so in need of holding; or `dropped`, mapped and not drawn.
   */
  readonly kind: 'foot' | 'raised' | 'dropped';
  /** The ground under it, local: nought for a dropped one, whose heights are the map's own. */
  readonly ground: number;
  /** The level its ground floor is at, where it has one. */
  readonly level?: number;
  /** #4870: whether the ground under it falls further than a house may stand on. */
  readonly steep?: boolean;
  readonly base: number;
  readonly top: number;
}

/** How a raised piece is drawn: as mapped, or brought down. */
export interface Held {
  /** Which piece holds it, or `undefined` where it is brought down to the ground. */
  readonly on: number | undefined;
  /**
   * The ground its heights are counted from: its own, or that of the raised
   * piece that holds it, so that the two meet on a slope as they do in the map.
   */
  readonly ground: number;
  /** How far its base is over that: its `min_height`, or less where it is brought down. */
  readonly lift: number;
}

/** The work the search may do, a piece, pooled: **20,000** points tested against an edge. */
export const HELD_WORK_PER_PIECE = 20_000;

/**
 * The most work between two places the search can be put down, but for one
 * piece's end: **1,000,000** points tested against an edge, under half a
 * millisecond on a laptop — #4871.
 */
const HELD_WORK_PER_STEP = 1_000_000;

/** What looking at one piece from another costs, in points tested against an edge: **64**, measured. */
const LOOK_WORK = 64;

/**
 * The most others a piece is found to touch: **1,024** — #4871, where the most
 * in two dense cities is 32. One look round a piece goes over all of them.
 */
const MAX_CONTACTS = 1_024;

/** How far apart two pieces that the map puts one on the other may be, metres. */
const MEETS_METRES = 0.1;

/** How far out of a wall another piece is looked for, metres: over what a tile rounds a corner by. */
const BESIDE_METRES = 0.5;

/** How much wall a piece must share to be held by it, along it and up it, metres. */
const SIDE_METRES = { along: 2, up: 1 } as const;

/**
 * How far from the building on the ground a chain of pieces fixed side by side
 * may reach, metres: **50** — #4871. The farthest of two dense cities reaches
 * 17. The belt draws a piece where the foot of its building is (`mapped-buildings.ts`
 * §`MappedBuildings.foot`), so one far from its foot came and went in plain sight.
 */
const SIDE_REACH_METRES = 50;

/** How many lines across a piece its {@link pointsIn} are on, and the most there are: a bit each. */
const LINES = 6;
const POINTS = 30;

const CELL_METRES = 32;

/**
 * The most cells a piece is looked for in: **512**, twice what the largest
 * square building the ride keeps reaches (`FOOTPRINT_MAX_AREA`). A sliver from
 * one end of a hostile tile to the other reaches thousands, and holds nothing.
 */
const MAX_CELLS = 512;

/** What another piece is to a raised one. */
interface Contact {
  readonly other: number;
  /** Which of the raised one's points are over or under it, a bit each. */
  readonly points: number;
  /** Whether the two overlap at all: a wide roof's points can all miss a thin stem. */
  readonly overlap: boolean;
  /** Whether they share {@link SIDE_METRES} of wall. */
  readonly beside: boolean;
}

/** What the search has done: of its pool, and since it was last put down. */
class Work {
  #left: number;
  #step = 0;

  constructor(pool: number) {
    this.#left = pool;
  }

  spend(units: number): void {
    this.#left -= units;
    this.#step += units;
  }

  get spent(): boolean {
    return this.#left <= 0;
  }

  /** Whether it is time to put the search down, which the caller then does. */
  due(): boolean {
    if (this.#step < HELD_WORK_PER_STEP) return false;
    this.#step = 0;
    return true;
  }
}

type Box = readonly [minX: number, maxX: number, minZ: number, maxZ: number];
type Points = readonly (readonly [x: number, z: number])[];

const bitsIn = (bits: number): number => {
  let count = 0;
  for (let left = bits; left !== 0; left &= left - 1) count += 1;
  return count;
};

/**
 * How each raised piece of `pieces` is drawn, by its index; `undefined` for
 * one that is left out. `pieces` holds `undefined` for what is no part of this.
 */
export function* heldParts(
  pieces: readonly (Piece | undefined)[],
  workPerPiece: number = HELD_WORK_PER_PIECE,
): Steps<Map<number, Held | undefined>> {
  const found = new Map<number, Held | undefined>();
  const raised: number[] = [];
  pieces.forEach((piece, index) => {
    if (piece?.kind === 'raised') raised.push(index);
  });
  if (raised.length === 0) return found;

  const work = new Work(workPerPiece * pieces.length);
  const { contacts, sizes, boxes } = yield* contactsOf(pieces, raised, work);
  const at = (index: number): Piece => pieces[index] as Piece;
  const liftOf = (index: number): number => at(index).base - at(index).ground;
  const touching = (index: number): readonly Contact[] => contacts.get(index) ?? [];
  const isDrawn = (index: number): boolean =>
    at(index).kind === 'foot' || found.get(index) !== undefined;
  /** Whether a piece is drawn, and not brought down: what may hold another from its side. */
  const standsAsMapped = (index: number): boolean =>
    at(index).kind === 'foot' || found.get(index)?.lift === liftOf(index);
  /** The box of the piece at the foot of what each held one is on. */
  const feet = new Map<number, Box>();
  const footOf = (index: number): Box => feet.get(index) ?? boxOf(at(index).outline);
  /** The ground `index` is counted from where `other` holds it. */
  const groundOn = (index: number, other: number): number =>
    found.get(other)?.ground ??
    (at(index).steep === true || at(other).steep === true ? at(other).level : undefined) ??
    at(index).ground;
  /** A drawn piece's base and top, as it is drawn. */
  const spanOf = (index: number): readonly [base: number, top: number] => {
    const { ground, base, top } = at(index);
    const held = found.get(index);
    return held === undefined ? [base, top] : [held.ground + held.lift, held.ground + top - ground];
  };
  /** How many metres of height a raised piece shares with a drawn one, under nought where they miss. */
  const shared = (index: number, other: number): number => {
    const from = groundOn(index, other) - at(index).ground;
    const [base, top] = spanOf(other);
    return Math.min(at(index).top + from, top) - Math.max(at(index).base + from, base);
  };
  /**
   * Which of a piece's points the map puts something under that is not drawn:
   * it was dropped or left out, or nothing is found to hold it yet.
   */
  const missingUnder = (index: number): number => {
    let points = 0;
    for (const contact of touching(index)) {
      if (isDrawn(contact.other)) continue;
      const { ground, top } = at(contact.other);
      const reaches = top - ground >= liftOf(index) - MEETS_METRES;
      if (reaches && liftOf(contact.other) < liftOf(index)) points |= contact.points;
    }
    return points;
  };
  /**
   * Which drawn piece holds `index`: of those it stands on, the one most of it
   * is over; and of those it is fixed to, the one whose building is nearest,
   * and not the first in the map's order (#4882). ⚠️ Of those that are held by
   * then: a piece is asked about as soon as one beside it is held, and never
   * again once it is, so where several chains meet, how far one of them reaches
   * can still be the map's order.
   */
  const holderOf = (index: number): number | undefined => {
    let under = 0;
    let standsOn: Contact | undefined;
    let fixedTo: Contact | undefined;
    let reach = Number.POSITIVE_INFINITY;
    const tall = at(index).top - at(index).base;
    for (const contact of touching(index)) {
      if (!isDrawn(contact.other)) continue;
      const height = shared(index, contact.other);
      if (contact.overlap && height >= -MEETS_METRES) {
        under |= contact.points;
        if (standsOn === undefined || bitsIn(contact.points) > bitsIn(standsOn.points)) {
          standsOn = contact;
        }
      }
      if (
        contact.beside &&
        height >= Math.min(SIDE_METRES.up, tall) - MEETS_METRES &&
        standsAsMapped(contact.other)
      ) {
        const away = apart(boxes.get(index) as Box, footOf(contact.other));
        if (away <= SIDE_REACH_METRES && away < reach) {
          fixedTo = contact;
          reach = away;
        }
      }
    }
    const missing = missingUnder(index);
    if (standsOn !== undefined && Math.max(1, bitsIn(under)) >= bitsIn(missing & ~under)) {
      return standsOn.other;
    }
    return bitsIn(missing) * 2 < (sizes.get(index) as number) ? fixedTo?.other : undefined;
  };

  /** Drawn pieces whose neighbours are not looked at yet. */
  const queue = [...contacts.keys()].filter((index) => at(index).kind === 'foot');
  const hold = (index: number, held: Held): void => {
    found.set(index, held);
    if (held.on !== undefined) feet.set(index, footOf(held.on));
    queue.push(index);
  };
  /** Holds every piece that something drawn reaches. */
  const spread = function* (): Steps<void> {
    for (let next = queue.pop(); next !== undefined; next = queue.pop()) {
      for (const { other: index } of touching(next)) {
        if (work.due()) yield undefined;
        if (work.spent) return;
        work.spend(LOOK_WORK);
        if (at(index).kind !== 'raised' || found.has(index)) continue;
        work.spend(2 * LOOK_WORK * touching(index).length);
        const on = holderOf(index);
        if (on !== undefined) hold(index, { on, ground: groundOn(index, on), lift: liftOf(index) });
      }
    }
  };
  yield* spread();

  for (const index of raised.sort((a, b) => liftOf(a) - liftOf(b) || a - b)) {
    yield undefined;
    if (found.has(index)) continue;
    const under = landing(index);
    const gap = liftOf(index) - under.lift;
    if (at(index).top - at(index).base < gap) {
      found.set(index, undefined);
      continue;
    }
    hold(index, under);
    yield* spread();
  }
  return found;

  /** Where a piece comes down to: the highest level that half of it finds something drawn at. */
  function landing(index: number): Held {
    const lower = touching(index)
      .filter(({ other, overlap }) => overlap && isDrawn(other))
      .map(({ other, points }) => {
        const ground = groundOn(index, other);
        return { on: other, ground, lift: spanOf(other)[1] - ground, points };
      })
      .filter(({ lift }) => lift > 0 && lift < liftOf(index))
      .sort((a, b) => b.lift - a.lift || a.on - b.on);
    let points = 0;
    for (const { on, ground, lift, points: more } of lower) {
      points |= more;
      if (bitsIn(points) * 2 >= (sizes.get(index) as number)) return { on, ground, lift };
    }
    return { on: undefined, ground: at(index).ground, lift: 0 };
  }
}

/**
 * Every raised piece's contacts, and every drawn piece's with the raised ones,
 * by index; and how many points each raised one is read at.
 */
function* contactsOf(
  pieces: readonly (Piece | undefined)[],
  raised: readonly number[],
  work: Work,
): Steps<{
  readonly contacts: ReadonlyMap<number, readonly Contact[]>;
  readonly sizes: ReadonlyMap<number, number>;
  readonly boxes: ReadonlyMap<number, Box>;
}> {
  const contacts = new Map<number, Contact[]>();
  const full = (index: number): boolean => (contacts.get(index)?.length ?? 0) >= MAX_CONTACTS;
  const add = (index: number, contact: Contact): void => {
    const list = contacts.get(index);
    if (list === undefined) contacts.set(index, [contact]);
    else list.push(contact);
  };
  // The raised pieces by the cells their boxes reach, and every piece looked up against them.
  const cells = new Map<number, number[]>();
  const boxes = new Map<number, Box>();
  const points = new Map<number, Points>();
  for (const index of raised) {
    if (work.due()) yield undefined;
    const piece = pieces[index] as Piece;
    const box = boxOf(piece.outline);
    boxes.set(index, box);
    work.spend(LOOK_WORK * POINTS + LINES * floatsOf(piece));
    points.set(index, pointsIn(piece, box));
    for (const cell of cellsOf(box)) {
      work.spend(LOOK_WORK);
      const list = cells.get(cell);
      if (list === undefined) cells.set(cell, [index]);
      else list.push(index);
    }
  }
  const seen = new Set<number>();
  for (const [other, piece] of pieces.entries()) {
    if (work.spent) break;
    if (piece === undefined) continue;
    yield undefined;
    const box = boxes.get(other) ?? boxOf(piece.outline);
    let own = points.get(other);
    seen.clear();
    for (const cell of cellsOf(box)) {
      work.spend(LOOK_WORK);
      for (const index of cells.get(cell) ?? []) {
        if (work.due()) yield undefined;
        work.spend(LOOK_WORK);
        // Two raised pieces are one pair, met from the later of the two.
        if (index === other || (piece.kind === 'raised' && index > other) || seen.has(index)) {
          continue;
        }
        seen.add(index);
        if (work.spent || full(index) || full(other)) continue;
        if (!(apart(box, boxes.get(index) as Box) <= BESIDE_METRES)) continue;
        const above = pieces[index] as Piece;
        work.spend(3 * POINTS * (floatsOf(above) + floatsOf(piece)));
        own ??= pointsIn(piece, box);
        const over = pointsOver(points.get(index) as Points, piece);
        const under = pointsOver(own, above);
        const overlap = over !== 0 || under !== 0;
        const beside =
          Math.max(sharedWall(above, piece), sharedWall(piece, above)) >= SIDE_METRES.along;
        if (!overlap && !beside) continue;
        add(index, { other, points: over, overlap, beside });
        add(other, { other: index, points: under, overlap, beside });
      }
    }
  }
  return { contacts, sizes: new Map([...points].map(([index, at]) => [index, at.length])), boxes };
}

const floatsOf = (piece: Piece): number =>
  piece.holes.reduce((floats, hole) => floats + hole.length, piece.outline.length);

/** Every cell a box reaches, or none of them past {@link MAX_CELLS}. */
function* cellsOf([minX, maxX, minZ, maxZ]: Box): Generator<number> {
  const across = (from: number, to: number): number =>
    Math.floor(to / CELL_METRES) - Math.floor(from / CELL_METRES) + 1;
  if (across(minX, maxX) * across(minZ, maxZ) > MAX_CELLS) return;
  for (let ix = Math.floor(minX / CELL_METRES); ix <= Math.floor(maxX / CELL_METRES); ix += 1) {
    for (let iz = Math.floor(minZ / CELL_METRES); iz <= Math.floor(maxZ / CELL_METRES); iz += 1) {
      yield (ix + 0x8000) * 0x1_0000 + (iz + 0x8000);
    }
  }
}

/** Up to {@link POINTS} points spread evenly over a piece, however thin or bent it is, off its holes. */
function pointsIn({ outline, holes }: Piece, [, , minZ, maxZ]: Box): Points {
  const runs: (readonly [z: number, from: number, to: number])[] = [];
  let all = 0;
  for (let line = 0; line < LINES; line += 1) {
    const z = minZ + ((maxZ - minZ) * (line + 0.5)) / LINES;
    const crossings: number[] = [];
    for (const ring of [outline, ...holes]) {
      for (let at = 0, before = ring.length - 2; at + 1 < ring.length; before = at, at += 2) {
        const ax = ring[at] as number;
        const az = ring[at + 1] as number;
        const bx = ring[before] as number;
        const bz = ring[before + 1] as number;
        if (az > z !== bz > z) crossings.push(((bx - ax) * (z - az)) / (bz - az) + ax);
      }
    }
    crossings.sort((a, b) => a - b);
    for (let at = 0; at + 1 < crossings.length; at += 2) {
      const from = crossings[at] as number;
      const to = crossings[at + 1] as number;
      runs.push([z, from, to]);
      all += to - from;
    }
  }
  const step = all / POINTS;
  const points: (readonly [number, number])[] = [];
  let next = step / 2;
  for (const [z, from, to] of runs) {
    for (; next < to - from && points.length < POINTS; next += step) points.push([from + next, z]);
    next -= to - from;
  }
  return points;
}

/** Which of `points` are inside `piece`, a bit each. */
function pointsOver(points: Points, piece: Piece): number {
  return points.reduce(
    (bits, [x, z], point) => (standsAt(piece, x, z) ? bits | (1 << point) : bits),
    0,
  );
}

/** How many metres of `piece`'s outline have `other` just outside them. */
function sharedWall(piece: Piece, other: Piece): number {
  const { outline } = piece;
  const corners = outline.length / 2;
  const edges = Array.from({ length: corners }, (_, corner) => {
    const next = (corner + 1) % corners;
    const x = outline[corner * 2] as number;
    const z = outline[corner * 2 + 1] as number;
    const dx = (outline[next * 2] as number) - x;
    const dz = (outline[next * 2 + 1] as number) - z;
    return { x, z, dx, dz, length: Math.hypot(dx, dz) };
  });
  const step = Math.max(1, edges.reduce((around, { length }) => around + length, 0) / POINTS);
  let wall = 0;
  let next = step / 2;
  for (const { x, z, dx, dz, length } of edges) {
    for (; next < length; next += step) {
      const px = x + (dx * next) / length;
      const pz = z + (dz * next) / length;
      for (const out of [BESIDE_METRES / length, -BESIDE_METRES / length]) {
        const ox = px + dz * out;
        const oz = pz - dx * out;
        if (!insideRing(outline, ox, oz) && standsAt(other, ox, oz)) wall += step;
      }
    }
    next -= length;
  }
  return wall;
}

const standsAt = (piece: Piece, x: number, z: number): boolean =>
  insideRing(piece.outline, x, z) && !piece.holes.some((hole) => insideRing(hole, x, z));

/** How far apart two boxes are, along whichever axis that is most; under nought where they overlap. */
const apart = (a: Box, b: Box): number =>
  Math.max(a[0] - b[1], b[0] - a[1], a[2] - b[3], b[2] - a[3]);

function boxOf(ring: Ring): Box {
  let [minX, maxX, minZ, maxZ] = [Infinity, -Infinity, Infinity, -Infinity];
  for (let at = 0; at + 1 < ring.length; at += 2) {
    minX = Math.min(minX, ring[at] as number);
    maxX = Math.max(maxX, ring[at] as number);
    minZ = Math.min(minZ, ring[at + 1] as number);
    maxZ = Math.max(maxZ, ring[at + 1] as number);
  }
  return [minX, maxX, minZ, maxZ];
}
