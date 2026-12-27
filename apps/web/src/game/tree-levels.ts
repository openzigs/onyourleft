// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Which level of detail a realistic tree is drawn at, and how two levels hand
 * over without a pop — #617, and since #5002 without going back.
 *
 * ## Three levels, held by the trees that have them
 *
 * A tree is drawn as its distant picture (the impostor), as its middle mesh or
 * as its full mesh. The frame has room for so many meshes and no more
 * ({@link treeSlots}), and the trees of BOTH kinds share them. A count rather
 * than a distance, for `realistic-budget.ts` §`REALISTIC_NEAR_MESHES`' reason:
 * a distance on a wooded road puts thirty trees in the near band, and a count
 * holds the frame's triangles whatever the road.
 *
 * A tree goes **up only** — from its picture to a mesh — and keeps what it has
 * until it leaves the camera's view, which is how a tree the rider passes
 * leaves it. What it frees goes to the nearest tree without
 * ({@link TreeHandOver}).
 *
 * ⚠️ **Until #5002 a tree's RANK decided**: the nearest was full, the next
 * four middle, and at each boundary one tree was drawn at both levels, the
 * split following its distance. Every tree that came into view or left it
 * moved every tree behind it a rank, so along a wooded road a tree went up a
 * level, down it and up again while the rider only closed on it, and one tree
 * or two stood half in one level and half in another in every frame. #5002
 * measured that on a real road; the same meshes held are the same triangles.
 *
 * ## Only trees the camera can see are ranked — #617's review
 *
 * A tree may take a mesh only if some part of it can be in the camera's view:
 * `three-renderer.ts` §`treeCanBeSeen`. Before, every tree the scatter belt
 * kept might, down to 60 m BEHIND the rider — and the one full mesh was
 * routinely spent on a tree the rider had just passed and could not see.
 * {@link TreeLevels.rankOnly} `'in-view'` is that old ranking, kept as the
 * browser gate's control.
 *
 * ## The dither, and why there is no blending
 *
 * A tree is drawn as a split of `[0, 1)` between its levels: the impostor
 * keeps `[0, low)`, the middle level `[low, high)` and the full mesh
 * `[high, 1)` of a screen-space hash — {@link writeInterval}. The shares are
 * complementary at every pixel, so the item's coverage is one level's there,
 * never two and never none. No alpha blending and no sorting: each is an
 * alpha-TESTED opaque draw, like every realistic surface (`three-renderer.ts`
 * §`prepareRealisticShape`). A tree is whole at one level but for the
 * {@link TreeLevels.handOverSeconds} it takes to go from one to the next.
 *
 * Pure, allocating nothing per frame: the belt calls it for every tree every
 * frame, and {@link TreeHandOver}'s memory is typed arrays sized once.
 */

/** How many trees are drawn at each mesh level, and how they go from one to the next. */
export interface TreeLevels {
  /** Trees drawn as the full mesh. */
  readonly near: number;
  /** Trees drawn as the middle mesh. */
  readonly middle: number;
  /**
   * Whether a tree holds its level and hands over to the next as a dither.
   * `false` is the hard swap by rank there was before #617, the nearest
   * `near` full and the next `middle` middle in every frame: the browser
   * gate's control, and a film shot's, whose every tree is full.
   */
  readonly dithered: boolean;
  /** How long a tree takes to go from one level to the next, seconds of the ride. */
  readonly handOverSeconds: number;
  /**
   * The fewest frames it may take, so that a frame long in coming moves no
   * tree further than the next: below this many frames in
   * {@link handOverSeconds} a hand-over takes longer instead.
   */
  readonly handOverFrames: number;
  /**
   * Which trees are ranked: `'visible'` only those the camera can see (the
   * product), `'in-view'` every tree the scatter belt keeps, down to 60 m
   * behind the rider — the ranking before #617's review, and the browser
   * gate's control for it. Since #4385 the shrubs' nearest meshes are ranked
   * by it too (`three-renderer.ts` §`RealisticVegetationBelt`).
   */
  readonly rankOnly: 'visible' | 'in-view';
}

/** How many trees each level may hold at once — the instanced meshes' capacities. */
export interface TreeSlots {
  readonly full: number;
  readonly middle: number;
  /**
   * How many of the nearest trees are followed frame to frame: twice what the
   * slots hold, so that a tree waiting for one is known before its turn.
   */
  readonly ranked: number;
}

/**
 * A tree part of the way from the middle mesh to the full one is submitted as
 * both and counted at both, so the slots are the most of each a frame draws.
 */
export function treeSlots(levels: TreeLevels): TreeSlots {
  const { near, middle, dithered } = levels;
  return { full: near, middle, ranked: (near + middle) * (dithered ? 2 : 1) };
}

/** The levels in order: the distant picture, the middle mesh, the full one. */
const PICTURE = 0;
const MIDDLE = 1;
const FULL = 2;

/**
 * Writes the part `[from, to)` of the screen hash a level of a tree keeps —
 * the `[low, high)` the shader discards outside of — into instance `index` of
 * an instance attribute three numbers wide (`InstancedMesh.instanceColor`'s).
 *
 * - An edge at 0 is written −1 and an edge at 1 is written 2, so a hash of
 *   exactly 0, or one a rounding short of 1, is never lost between two levels.
 * - The whole of `[0, 1)` is written `[0, 0)`, which the shader reads as "no
 *   dither" — so a mesh drawn with no keep at all (three's default attribute
 *   value is nought) keeps every fragment rather than none.
 * - `under`, the middle level of a bare tree that is handing over to its full
 *   mesh (#4860): `to` is written 1 more, which its shader takes off again and
 *   reads as "all of its wood" (`three-renderer.ts` §`BARE_DITHER`).
 *
 * Into the attribute's own array rather than a tuple, so a frame allocates
 * nothing.
 */
export function writeInterval(
  into: Float32Array,
  index: number,
  from: number,
  to: number,
  under = false,
): void {
  const at = index * 3;
  const whole = from <= 0 && to >= 1;
  into[at] = whole ? 0 : from <= 0 ? -1 : from;
  into[at + 1] = whole ? 0 : to >= 1 ? 2 : under ? to + 1 : to;
  into[at + 2] = 0;
}

/**
 * How near a tree must be to take the last mesh of a level, and the last but
 * one, metres from the rider: a tree further off leaves those for a tree that
 * comes into view beside the road ahead of it, which would otherwise stand
 * there as its picture until something nearer was passed.
 */
const LAST_MIDDLE_METRES: readonly number[] = [30, 60];
const LAST_FULL_METRES: readonly number[] = [35];

/**
 * Nearer than this a tree at its middle mesh stays at it, metres: the two are
 * one tree at 15 m, but going from one to the other is a second of stipple
 * over whatever share of the picture the tree is, and nearer than this that
 * is a third of it.
 */
const FULL_AT_LEAST_METRES = 15;

/**
 * How much further off than it has been a tree must be before it may give its
 * mesh to a nearer one, metres. A rider closing on a tree never takes it down
 * a level; one whose road has turned away from it does.
 */
const RECEDED_METRES = 5;

/**
 * How much of the ride's time a hand-over may still owe, seconds. The ride's
 * clock moves in steps of 0.05 s (`simulation.ts` §`SIMULATION_STEP_SECONDS`),
 * so between two frames it goes on by none of one or by all of it: what a
 * frame may not spend at once is kept for those after it, two steps at most.
 */
const MOST_OWED_SECONDS = 0.1;

/**
 * How long a full mesh the quality rung has stopped drawing waits for a middle
 * one to come free by itself, seconds. A riding rider passes a tree about once
 * a second; one who stands still passes none, and the rung has yet to shed
 * what it is there to shed: the furthest middle mesh then makes room.
 */
const WAIT_SECONDS = 1;

/**
 * After how many frames of one time the ride's clock is standing, and not
 * between two of its steps: 0.05 s is twelve frames of a 240 Hz display.
 */
const STANDING_FRAMES = 12;

/**
 * Which trees hold which level, frame to frame, and how far each is through
 * its hand-over — #617's review, #5002.
 *
 * ## What it holds
 *
 * - **A tree goes up a level, and never down one while the rider closes on
 *   it.** It goes down only where the road has turned away from it by
 *   {@link RECEDED_METRES} and a nearer tree wants its mesh, or from the full
 *   mesh to the middle one where the quality rung has stopped drawing full
 *   ones. With every middle mesh held it keeps its full one until one is
 *   free: it is among the nearest, and its picture there is the change a
 *   rider sees most. It has the first that is, and where none has come free
 *   in {@link WAIT_SECONDS} the furthest tree with one goes to its picture.
 * - **From its picture straight to the best mesh there is**, so most trees
 *   change once in the whole of their way past the rider. One that took the
 *   middle mesh goes on to the full one only where one is free and the tree is
 *   still {@link FULL_AT_LEAST_METRES} off.
 * - **Inside the slots.** A level is taken only if one is free, by the nearest
 *   tree without; a tree on its way from one level to the next holds both.
 * - **Over {@link TreeLevels.handOverSeconds} of the ride**, whatever the
 *   frame rate and however it wanders (#5002), and never more in one frame
 *   than its {@link TreeLevels.handOverFrames}th part. Where the ride's clock
 *   stands, as in a held ride, it goes on by that part a frame, so no tree is
 *   left standing half in one level and half in another.
 *
 * A tree that comes into view near the rider starts at the level it is given:
 * it comes in from beside the picture, and there is nothing of it on screen to
 * change shape. So does every tree of a view's first frame.
 *
 * ## ⚠️ What it cannot hold, and why
 *
 * - **A tree that leaves the scatter belt's own frame** — beyond the rung's
 *   budget, or past the corridor's ends — is not drawn at all from that frame,
 *   whatever it was. That is the scatter's cut, not the levels', and the
 *   stylised world cuts the same item at the same frame.
 * - **A tree that leaves the camera's view is let go at once** — its slots are
 *   free that frame — because nothing of it is on screen to pop.
 */
export class TreeHandOver {
  readonly #levels: TreeLevels;
  readonly #slots: TreeSlots;
  /** The most of the ride's time one frame may spend on a hand-over, seconds. */
  readonly #most: number;
  /** The share of a hand-over this frame moves it. @see begin */
  #step = 1;
  /** The ride's clock at the last frame, and for how many frames it has read so. */
  #seconds = Number.NaN;
  #standing = 0;
  /** @see MOST_OWED_SECONDS */
  #owed = 0;
  /** For how long a full mesh the rung no longer draws has waited for a middle one. @see WAIT_SECONDS */
  #waited = 0;
  /** The finest level this frame's rung draws. @see begin */
  #finest: number = FULL;
  /** This frame's table and last frame's, swapped by {@link begin}. */
  #now: HandOverTable;
  #then: HandOverTable;

  constructor(levels: TreeLevels) {
    this.#levels = levels;
    this.#slots = treeSlots(levels);
    this.#most = levels.handOverSeconds / Math.max(1, levels.handOverFrames);
    // Every tree followed, and as many again that hold a mesh and are further.
    const tracked = this.#slots.ranked + this.#slots.full + this.#slots.middle;
    this.#now = handOverTable(tracked);
    this.#then = handOverTable(tracked);
  }

  /** Forgets every tree — for a belt hidden and shown again. */
  reset(): void {
    this.#now.count = 0;
    this.#then.count = 0;
  }

  /**
   * Starts a frame: its trees are named with {@link aim} and {@link carry}.
   * `nearest` is the finest level the quality rung draws a tree at — #3282
   * (`quality.ts` §`QualitySettings.nearestTrees`); `seconds` is the ride's
   * clock.
   */
  begin(nearest: 'full' | 'middle', seconds: number): void {
    this.#finest = nearest === 'full' ? FULL : MIDDLE;
    this.#step = this.#shareOf(seconds);
    const then = this.#then;
    this.#then = this.#now;
    this.#now = then;
    this.#now.count = 0;
    this.#then.matched.fill(0, 0, this.#then.count);
  }

  /** How much of a hand-over the frame at `seconds` does. */
  #shareOf(seconds: number): number {
    const passed = seconds - this.#seconds;
    this.#seconds = seconds;
    this.#standing = passed === 0 ? this.#standing + 1 : 0;
    // A clock gone back is another ride, and a first frame has none before it.
    this.#owed = Math.min(MOST_OWED_SECONDS, this.#owed + (passed > 0 ? passed : 0));
    if (this.#standing >= STANDING_FRAMES) this.#owed = this.#most;
    const spent = Math.min(this.#owed, this.#most);
    this.#owed -= spent;
    return this.#most > 0 ? spent / this.#levels.handOverSeconds : 1;
  }

  /**
   * Names one of the nearest trees the camera can see, nearest first, and how
   * far off it is. Returns its entry, or −1 if the table is full.
   */
  aim(x: number, z: number, distance: number): number {
    return this.#enter(x, z, distance, this.#find(this.#then, x, z));
  }

  /**
   * Names a tree in view that is not one of the nearest, if it holds a mesh:
   * it keeps it. Returns its entry, or −1 if it is its picture alone.
   */
  carry(x: number, z: number, distance: number): number {
    const was = this.#find(this.#then, x, z);
    if (was < 0) return -1;
    if (this.#then.level[was] === PICTURE && (this.#then.low[was] ?? 1) >= 1) return -1;
    return this.#enter(x, z, distance, was);
  }

  /** The entry this frame for the tree at `(x, z)`, or −1. */
  find(x: number, z: number): number {
    return this.#find(this.#now, x, z);
  }

  /** The share of entry `entry` drawn as its picture this frame, once {@link settle}d. */
  low(entry: number): number {
    return this.#now.low[entry] ?? 1;
  }

  /** The share of it drawn as its picture or its middle mesh; the rest is the full one. */
  high(entry: number): number {
    return this.#now.high[entry] ?? 1;
  }

  /** Gives every free level to the nearest tree that may have it, and moves every hand-over on. */
  settle(): void {
    const now = this.#now;
    if (!this.#levels.dithered) {
      for (let entry = 0; entry < now.count; entry += 1) {
        const rank = entry + (this.#finest === FULL ? 0 : this.#levels.near);
        const { near, middle } = this.#levels;
        const level = rank < near ? FULL : rank < near + middle ? MIDDLE : PICTURE;
        this.#standAt(entry, level);
      }
      return;
    }
    let full = 0;
    let middle = 0;
    for (let entry = 0; entry < now.count; entry += 1) {
      if (this.#holdsFull(entry)) full += 1;
      if (this.#holdsMiddle(entry)) middle += 1;
    }
    // A rung that draws no full mesh: each goes back to the middle one, the
    // nearest first and before any tree without a mesh, as soon as one is free.
    let waiting = 0;
    for (let entry = 0; entry < now.count; entry += 1) {
      if (now.level[entry] !== FULL || this.#finest === FULL) continue;
      const holds = this.#holdsMiddle(entry);
      if (!holds && middle >= this.#slots.middle) {
        waiting += 1;
        continue;
      }
      if (!holds) middle += 1;
      now.level[entry] = MIDDLE;
    }
    this.#waited = waiting > 0 ? this.#waited + this.#step * this.#levels.handOverSeconds : 0;
    if (this.#waited >= WAIT_SECONDS) this.#makeRoom(waiting);
    const first = this.#then.count === 0;
    for (let entry = 0; entry < now.count; entry += 1) {
      const distance = now.distance[entry] ?? 0;
      const level = now.level[entry] ?? PICTURE;
      const fresh = now.fresh[entry] === 1;
      const fullFree =
        this.#finest === FULL && mayTake(this.#slots.full - full, distance, LAST_FULL_METRES);
      const middleFree = mayTake(this.#slots.middle - middle, distance, LAST_MIDDLE_METRES);
      if (fresh && (first || entry < this.#slots.full + this.#slots.middle)) {
        if (fullFree) full += 1;
        else if (middleFree) middle += 1;
        this.#standAt(entry, fullFree ? FULL : middleFree ? MIDDLE : PICTURE);
      } else if (level === PICTURE) {
        if (this.#holdsMiddle(entry)) {
          // On its way down, and near enough again to be a mesh: it turns round.
          if (middleFree) now.level[entry] = MIDDLE;
        } else if (fullFree) {
          // Straight to the full mesh, where there is one to have: one change and not two.
          now.level[entry] = FULL;
          full += 1;
        } else if (middleFree) {
          now.level[entry] = MIDDLE;
          middle += 1;
        } else if (distance < (LAST_MIDDLE_METRES[0] ?? 0)) this.#giveUp(MIDDLE, distance, middle);
      } else if (level === MIDDLE && now.low[entry] === 0 && now.high[entry] === 1) {
        if (distance < FULL_AT_LEAST_METRES) continue;
        if (fullFree) {
          now.level[entry] = FULL;
          full += 1;
        } else if (this.#finest === FULL && distance < (LAST_FULL_METRES[0] ?? 0)) {
          middle += this.#giveUp(FULL, distance, middle);
        }
      }
    }
    for (let entry = 0; entry < now.count; entry += 1) {
      const level = now.level[entry] ?? PICTURE;
      const low = now.low[entry] ?? 1;
      const high = now.high[entry] ?? 1;
      now.low[entry] = approach(low, level === PICTURE ? 1 : 0, this.#step);
      now.high[entry] = approach(high, level === FULL ? 0 : 1, this.#step);
    }
  }

  /** Puts entry `entry` at `level`, whole, this frame. */
  #standAt(entry: number, level: number): void {
    this.#now.level[entry] = level;
    this.#now.low[entry] = level === PICTURE ? 1 : 0;
    this.#now.high[entry] = level === FULL ? 0 : 1;
  }

  #holdsFull(entry: number): boolean {
    return this.#now.level[entry] === FULL || (this.#now.high[entry] ?? 1) < 1;
  }

  #holdsMiddle(entry: number): boolean {
    const { level, low, high } = this.#now;
    return level[entry] === MIDDLE || (high[entry] ?? 1) > (low[entry] ?? 1);
  }

  /**
   * Sends the furthest trees at the middle mesh to their pictures, until as
   * many are on their way there as full meshes are `waiting` for theirs.
   */
  #makeRoom(waiting: number): void {
    const now = this.#now;
    let leaving = 0;
    for (let entry = 0; entry < now.count; entry += 1) {
      if (now.level[entry] === PICTURE && this.#holdsMiddle(entry)) leaving += 1;
    }
    for (; leaving < waiting; leaving += 1) {
      let furthest = -1;
      for (let entry = 0; entry < now.count; entry += 1) {
        if (now.level[entry] !== MIDDLE) continue;
        if (furthest < 0 || (now.distance[entry] ?? 0) > (now.distance[furthest] ?? 0)) {
          furthest = entry;
        }
      }
      if (furthest < 0) return;
      now.level[furthest] = PICTURE;
    }
  }

  /**
   * Sends the furthest tree at `level` down, if the rider has been
   * nearer it than now and a tree at `distance` is nearer still: what it frees
   * goes to the nearest tree without, once it is through its hand-over. One at
   * a time. Returns how many middle meshes more that takes, `middle` being held.
   */
  #giveUp(level: number, distance: number, middle: number): number {
    const now = this.#now;
    let furthest = -1;
    for (let entry = 0; entry < now.count; entry += 1) {
      const away = now.distance[entry] ?? 0;
      // One is on its way down already.
      if (
        (now.level[entry] ?? 0) < level &&
        (level === FULL ? this.#holdsFull(entry) : this.#holdsMiddle(entry))
      )
        return 0;
      if (now.level[entry] !== level || away <= distance) continue;
      if (away < (now.nearest[entry] ?? 0) + RECEDED_METRES) continue;
      if (furthest < 0 || away > (now.distance[furthest] ?? 0)) furthest = entry;
    }
    if (furthest < 0) return 0;
    // A full one to the middle mesh where there is one, and past the slots never.
    const takes = level === FULL && middle < this.#slots.middle;
    now.level[furthest] = takes ? MIDDLE : PICTURE;
    return takes ? 1 : 0;
  }

  #enter(x: number, z: number, distance: number, was: number): number {
    const now = this.#now;
    if (now.count >= now.x.length) return -1;
    const entry = now.count;
    now.count += 1;
    now.x[entry] = x;
    now.z[entry] = z;
    now.distance[entry] = distance;
    now.fresh[entry] = was >= 0 ? 0 : 1;
    if (was >= 0) {
      const then = this.#then;
      then.matched[was] = 1;
      now.low[entry] = then.low[was] ?? 1;
      now.high[entry] = then.high[was] ?? 1;
      now.level[entry] = then.level[was] ?? PICTURE;
      now.nearest[entry] = Math.min(distance, then.nearest[was] ?? distance);
    } else {
      this.#standAt(entry, PICTURE);
      now.nearest[entry] = distance;
    }
    return entry;
  }

  #find(table: HandOverTable, x: number, z: number): number {
    const matching = table === this.#then;
    for (let entry = 0; entry < table.count; entry += 1) {
      if (matching && table.matched[entry] === 1) continue;
      if (table.x[entry] === x && table.z[entry] === z) return entry;
    }
    return -1;
  }
}

/** Whether a tree at `distance` may take one of `free` meshes. @see LAST_MIDDLE_METRES */
function mayTake(free: number, distance: number, last: readonly number[]): boolean {
  return free > 0 && distance < (last[free - 1] ?? Number.POSITIVE_INFINITY);
}

/** One frame's remembered trees. @see TreeHandOver */
interface HandOverTable {
  readonly x: Float64Array;
  readonly z: Float64Array;
  /** How far from the rider it is, and the nearest it has been. */
  readonly distance: Float64Array;
  readonly nearest: Float64Array;
  /** The level it is at or on its way to. */
  readonly level: Uint8Array;
  /** Where its split is drawn. */
  readonly low: Float64Array;
  readonly high: Float64Array;
  /** 1 for a tree with no earlier frame. */
  readonly fresh: Uint8Array;
  /** 1 once a later frame has claimed this entry. */
  readonly matched: Uint8Array;
  count: number;
}

function handOverTable(capacity: number): HandOverTable {
  return {
    x: new Float64Array(capacity),
    z: new Float64Array(capacity),
    distance: new Float64Array(capacity),
    nearest: new Float64Array(capacity),
    level: new Uint8Array(capacity),
    low: new Float64Array(capacity),
    high: new Float64Array(capacity),
    fresh: new Uint8Array(capacity),
    matched: new Uint8Array(capacity),
    count: 0,
  };
}

/** `from` moved at most `step` towards `to`, and to it exactly where the last step falls a rounding short. */
function approach(from: number, to: number, step: number): number {
  if (Math.abs(to - from) <= step * 1.000001) return to;
  return to > from ? from + step : from - step;
}
