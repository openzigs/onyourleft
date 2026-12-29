// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * At which level of detail each person beside the road is drawn — #5034.
 *
 * ## What it holds to
 *
 * - **Nobody changes level in one frame.** Across a boundary a person is drawn
 *   at both levels, each in the pixels of a pattern the other leaves
 *   (`three-renderer.ts` §`PEOPLE_DITHER_GLSL`), and the shares are a
 *   continuous function of how far off they are.
 * - **Nobody near is drawn by that pattern.** Every change is over by
 *   {@link SOLID_METRES}: closer than that a person is whole at one level.
 * - **A frame's people are under `realistic-budget.ts`
 *   §`REALISTIC_PEOPLE_TRIANGLES`**, always: a level is given only where the
 *   frame has room for the person at both sides of the change.
 *
 * Three things that cannot all be had from where people stand alone: were a
 * full street's nearest drawn finely, the next one along would have to change
 * right in front of the rider. So a level is CLAIMED, on the way in, between
 * its reach and {@link LAST_CLAIM_METRES}, by whoever the frame has room for,
 * and kept until they are out past where they claimed it, or gone. Somebody
 * for whom there was no room then goes by at the level they had, unchanged.
 * Somebody first seen this frame — a ride's first, a corner's — has no change
 * to hide and is given what there is room for at once, the nearest first; and
 * so is everybody, where the view cuts to another place ({@link CUT_METRES}).
 *
 * The middle level is kept for everybody who may come to want it before a
 * near one is given to anybody ({@link MIDDLE_KEPT_METRES}).
 *
 * Pure, and names no rendering library.
 */

import type { PeopleLevel } from './people-body';

/**
 * How many triangles a frame's people may be: **32 000**.
 *
 * `realistic-budget.ts` §`REALISTIC_PEOPLE_TRIANGLES`, which `people-levels.test.ts` holds it to.
 */
export const PEOPLE_ROOM_TRIANGLES = 32_000;

/** How far from the eye a person is still wanted at each level, metres. */
export const LEVEL_REACH = { near: 25, middle: 45 } as const;

/**
 * Nearer the eye than this, metres, everybody is drawn whole: **20**. The eye
 * is `camera.ts` §`CAMERA_BEHIND_METRES` behind the rider, so it is everybody
 * within 15 m of either.
 */
export const SOLID_METRES = 20;

/** The nearest a level may be claimed, metres: the change has the rest of the way to {@link SOLID_METRES}. */
const LAST_CLAIM_METRES = 22;

/** The most metres a change is spread over. */
const CHANGE_METRES = 8;

/** Who the middle level's room is kept for: everybody nearer than this, metres. */
const MIDDLE_KEPT_METRES = 55;

/** How many metres nobody arrives or leaves inside the edge of who is drawn. */
const EDGE_METRES = 12;

/**
 * Further than this in one frame, metres, and the view has cut to somewhere
 * else — a stall, a tab come back to: **5**, three frames' worth at the
 * fastest anybody rides and the slowest anything draws.
 */
const CUT_METRES = 5;

/** One person as the levels are given out. */
export interface LevelWanted {
  /** Who they are, the same number every frame. */
  readonly id: number;
  /** How far from the eye. */
  readonly metres: number;
  /** What each level of them is to draw. */
  readonly triangles: Readonly<Record<PeopleLevel, number>>;
}

/** Where each level's share of a person's pixels begins and ends in `[0, 1]`; `[a, a]` draws nothing. */
export type LevelShares = Readonly<Record<PeopleLevel, readonly [number, number]>>;

interface Held {
  /** How far off they were, last frame. */
  readonly metres: number;
  /** How far off they were when each level was claimed. */
  middle?: number;
  near?: number;
}

const held01 = (value: number): number => Math.min(1, Math.max(0, value));

/** How much of a level claimed at `from` metres is there at `metres`. */
function changed(metres: number, from: number | undefined): number {
  if (from === undefined) return 0;
  const whole = Math.max(SOLID_METRES, from - CHANGE_METRES);
  return held01((from - metres) / (from - whole));
}

/** How much of a person at the edge of who is drawn is there: 1 inside, 0 at `edge` metres. */
export function presentAt(distance: number, edge: number): number {
  const whole = Math.max(SOLID_METRES, edge - EDGE_METRES);
  return edge <= whole ? 1 : held01((edge - distance) / (edge - whole));
}

/** The levels a view's people are drawn at, from one frame to the next. */
export class PeopleLevels {
  #held = new Map<number, Held>();

  /**
   * This frame's shares, in the order of `people`, of at most `room`
   * triangles between them.
   */
  give(people: readonly LevelWanted[], room: number): readonly LevelShares[] {
    const last = this.#held;
    const before = new Map<number, Held>();
    for (const { id, metres } of people) {
      const was = last.get(id);
      if (was !== undefined && Math.abs(was.metres - metres) <= CUT_METRES) before.set(id, was);
    }
    this.#held = new Map();
    let left = room;
    const spend = (cost: number): boolean => {
      if (cost > left) return false;
      left -= cost;
      return true;
    };
    for (const { id, metres, triangles } of people) {
      const was = before.get(id);
      const now: Held = { metres };
      // Kept until they are out past where they claimed it.
      if (was?.middle !== undefined && metres < was.middle) now.middle = was.middle;
      if (was?.near !== undefined && metres < was.near) now.near = was.near;
      this.#held.set(id, now);
      left -= triangles.far;
      if (now.middle !== undefined) left -= triangles.middle;
      if (now.near !== undefined) left -= triangles.near;
    }
    const nearest = [...people].sort((a, b) => a.metres - b.metres);
    const claims = (level: 'near' | 'middle', { id, metres }: LevelWanted): number | undefined => {
      const reach = LEVEL_REACH[level];
      if (metres >= reach) return undefined;
      // First seen: nothing to change from, so whatever it is at where they are.
      if (!before.has(id)) return reach;
      return metres >= LAST_CLAIM_METRES ? metres : undefined;
    };
    for (const person of nearest) {
      const now = this.#held.get(person.id) as Held;
      if (now.middle !== undefined) continue;
      const from = claims('middle', person);
      if (from !== undefined && spend(person.triangles.middle)) now.middle = from;
    }
    // What those on their way in will want of the middle level, before anybody is given the near one.
    for (const { id, metres, triangles } of people) {
      if (this.#held.get(id)?.middle === undefined && metres < MIDDLE_KEPT_METRES) {
        left -= triangles.middle;
      }
    }
    for (const person of nearest) {
      const now = this.#held.get(person.id) as Held;
      if (now.near !== undefined || now.middle === undefined) continue;
      const from = claims('near', person);
      if (from !== undefined && spend(person.triangles.near)) now.near = from;
    }
    return people.map(({ id, metres }) => {
      const now = this.#held.get(id) as Held;
      const near = changed(metres, now.near);
      const middle = Math.max(near, changed(metres, now.middle));
      return { near: [0, near], middle: [near, middle], far: [middle, 1] };
    });
  }
}

/** `shares` of somebody who is only partly there. @see presentAt */
export function sharesPresent(shares: LevelShares, present: number): LevelShares {
  const most = ([from, to]: readonly [number, number]): readonly [number, number] => [
    Math.min(from, present),
    Math.min(to, present),
  ];
  return { near: most(shares.near), middle: most(shares.middle), far: most(shares.far) };
}
