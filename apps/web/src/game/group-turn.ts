// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **How a group goes round a turnaround** —
 * [#4796](https://github.com/openzigs/onyourleft/issues/4796).
 *
 * ## Why
 *
 * A group ride's riders are drawn ACROSS THE ROAD from their own place on it:
 * the road's point at their odometer, and their lane along its normal there
 * (`scene.ts` §`markerAt`). Where a route turns back at one point
 * (`turnarounds.ts`) the drawn road is folded onto itself and its normal
 * swings through half a turn in the fold's last few metres, so that rule put
 * a rider 4 m before the turn, one at it and one 4 m after it within 1.6 m of
 * each other, facing three ways, each leaning 23° to 33° into a "bend" the
 * racing line read as having no radius at all. The owner's tablet, 2026-12-24:
 * three riders standing in each other at the tip, leaning in opposite
 * directions.
 *
 * ## What is drawn
 *
 * At the turning point the group goes round ONE arc, drawn from the route's
 * own two chords there, which are straight for a sample either side of it:
 *
 * - **out to the outside** of the turn on the way in, so there is road to
 *   turn across, and to the outside again on the way out;
 * - **round a circle** of {@link GROUP_TURN_RADIUS_METRES} for the group's
 *   line, in along the way in's heading and out along the way out's, its
 *   centre {@link GROUP_TURN_CENTRE_PAST_TIP_METRES} past the tip of the
 *   drawn road's fold, on the level part of the turning place
 *   (`turning-place.ts`). The arc is as long as the odometer it is ridden over, so nobody
 *   is drawn faster or slower than they ride, and the line's 2.4 m from wheel
 *   to wheel (`packages/domain` §`GROUP_LINE_SPACING_METRES`) is 2.4 m round
 *   the arc;
 * - **a rider in another lane on a circle about the same centre**, smaller to
 *   the inside and larger to the outside, so riders abreast stay abreast and
 *   no two lanes cross — and the lanes drawn {@link GROUP_TURN_LANE_SHARE} as
 *   far apart as on the road, as a group closes up to go round: three lanes
 *   at their full 1.75 m need a turn 8.6 m across, and the road is 7;
 * - **leaning as that speed and that circle ask**, `tan φ = v²/(g·r)`, and
 *   never past {@link GROUP_TURN_LEAN_RADIANS}.
 *
 * ## How a rider gets onto it
 *
 * The route is only known to be straight from the sample before the turn to
 * the sample after it (`turnarounds.ts` §`Turnaround.before`, 10 m to 20 m
 * each way), so the arc and its two tangents are used no further out than
 * that:
 *
 * - over the {@link GROUP_TURN_EASE_METRES} before that sample a rider stays
 *   on the ROAD, wherever it goes, and is moved across it from their own
 *   lane to where the turn has that lane ({@link GroupTurnPlace.lateral}, by
 *   {@link GroupTurnPlace.share});
 * - at that sample they are on the arc's tangent, which is the same place
 *   where the road is straight, and from there they are drawn along it and
 *   not on the road ({@link GroupTurnPlace.placed}, eased in over the
 *   {@link GROUP_TURN_ONTO_METRES} before): the drawn road gathers its last
 *   metres into the fold, ten metres of odometer over five of ground, and
 *   the tangent does not;
 * - along the tangent they are drawn at one steady pace, a little under the
 *   odometer's (0.88 of it at the least on the routes `group-turn.test.ts`
 *   rides), because the arc begins up to 1.3 m
 *   sooner than the odometer has it where the turn was recorded inside a
 *   step of the grid;
 * - and the same going away. Nobody steps as the turn comes into reach.
 *
 * ⚠️ **A drawing, never physics** — `drawn-line.ts`' rule. The odometer, the
 * gaps the group is held to, the draft, the HUD and the trainer never read
 * this file. And a group ride only: a lap race and a Delivery round draw a
 * rider where the game's own events meet them (`scene.ts` §`easingLine`).
 *
 * Pure: no clock, no `three`, no DOM.
 */

import { MAXIMUM_LEAN_RADIANS } from './racing-line';
import type { Turnaround } from './turnarounds';

/**
 * The radius the group's own line goes round a turnaround at, in metres:
 * **2.3**. With the lanes closed up ({@link GROUP_TURN_LANE_SHARE}) the
 * outside lane comes in 3.0 m from the middle of a 7 m road and the inside
 * one goes round at 1.6 m.
 */
export const GROUP_TURN_RADIUS_METRES = 2.3;

/**
 * How far past the tip of the fold the arc's centre stands, in metres:
 * **1.5**. The tip is where the DRAWN road ends (`turnarounds.ts`
 * §`Turnaround.tipX`), five metres short of a turn recorded on a sample of
 * the grid and up to a metre more short of one recorded inside a step; from
 * there the arc is in the same place on the turning place whichever it is.
 * At 1.5 m, on a turn recorded on a sample, a rider comes onto the arc as far
 * along the road as their odometer says.
 */
export const GROUP_TURN_CENTRE_PAST_TIP_METRES = 1.5;

/**
 * How far apart the lanes are drawn round the turn, as a share of how far
 * apart they are on the road: **0.4** — the pull-off lane's 1.75 m from the
 * line (`lanes.ts` §`LANE_OFFSETS_METRES`) is 0.7 m, which is still clear of
 * the line's bars.
 */
export const GROUP_TURN_LANE_SHARE = 0.4;

/**
 * The most a rider leans round the turn, in radians: **20°**. The speed and
 * the circle ask for more at any speed a group rides at (47° at 20 km/h), and
 * no rider gets round 2.3 m at that; what is drawn is a rider leaning as far
 * as one does in a turn in the road, and never further than the speed asks.
 */
export const GROUP_TURN_LEAN_RADIANS = Math.min(MAXIMUM_LEAN_RADIANS, (20 * Math.PI) / 180);

/**
 * Over how far a rider is moved across the road to the turn's lane before
 * the route's last straight to the turn, and back after it, in metres: **20**.
 */
export const GROUP_TURN_EASE_METRES = 20;

/**
 * Over how far before the route's last straight to the turn a rider is moved
 * from their place on the road to the turn's own, and back after its first
 * straight from it, in metres: **4**. The two are one place where the road
 * is straight; where it bends just there, this is how far the difference is
 * eased over.
 */
export const GROUP_TURN_ONTO_METRES = 4;

/**
 * The furthest from a turning point the turn moves any rider, in metres of
 * odometer: **45** — two steps of a route's grid (`packages/domain`
 * §`PROFILE_RESOLUTION_METRES`, which a profile's own is within a part in a
 * hundred of) and {@link GROUP_TURN_EASE_METRES}, and a little. What
 * `scene.ts` looks for a turn within.
 */
export const GROUP_TURN_REACH_METRES = 45;

/** Over how far before the arc a rider leans into it, and after it comes upright, in metres: **4**. */
const LEAN_EASE_METRES = 4;

/** The least radius any lane goes round at, in metres: **0.8**, a bicycle turned on the spot. */
const LEAST_RADIUS_METRES = 0.8;

const GRAVITY = 9.81;

/** Where the turn draws a rider, and how far it is the turn's to say. */
export interface GroupTurnPlace {
  /** The rider's place on the arc or its tangents, local metres. */
  readonly x: number;
  readonly z: number;
  /** A unit vector the way the rider is going there. */
  readonly headingX: number;
  readonly headingZ: number;
  /** The lean round the turn, radians, positive toward the road's normal (the right). */
  readonly lean: number;
  /**
   * Where across the road the turn has the rider's lane, metres from the
   * route's own line, positive to the right: before the arc from the way in,
   * and after it from the way out.
   */
  readonly lateral: number;
  /**
   * How far the rider's place across the road is the turn's: 1 on the
   * route's last straight to the turn (`Turnaround.before`) and its first
   * from it, 0 {@link GROUP_TURN_EASE_METRES} further out, eased between.
   */
  readonly share: number;
  /** How fast {@link share} changes, a metre of odometer. */
  readonly shareRate: number;
  /**
   * How far the rider is drawn at `(x, z)` rather than on the road: 1 on the
   * route's last straight to the turn and its first from it, 0
   * {@link GROUP_TURN_ONTO_METRES} further out.
   */
  readonly placed: number;
  /**
   * How far from the arc the rider is, along its tangent: 0 on the arc, 1
   * where the route's straight begins and beyond. The turning place the arc
   * is on stands where it stands, and the road beyond it may be drawn moved
   * (`terrain.ts` §`towardTheRidersPass`): a rider is moved with the road by
   * this much of it.
   */
  readonly out: number;
}

/** `0` at `0`, `1` at `1`, level at both ends. */
function smooth(share: number): number {
  const s = Math.min(1, Math.max(0, share));
  return s * s * (3 - 2 * s);
}

/**
 * Where a rider `offset` metres of odometer past `turn`'s turning point
 * (before it, below nought) is drawn going round it, in the lane `lane`
 * metres across from the group's line (positive to the right), at `speed`
 * metres a second along the route. `undefined` further out than the turn
 * moves anybody, which is never further than
 * {@link GROUP_TURN_REACH_METRES}. @see the module note
 */
export function groupTurnPlace(
  turn: Turnaround,
  offset: number,
  lane: number,
  speed: number,
): GroupTurnPlace | undefined {
  const { hand, radians } = turn;
  // Half the odometer the arc is ridden over, which is half the line's arc.
  const half = (GROUP_TURN_RADIUS_METRES * radians) / 2;
  const from = Math.abs(offset);
  // How far the route runs straight on this side of the turn.
  const straight = offset < 0 ? turn.before : turn.after;
  const through = (straight + GROUP_TURN_EASE_METRES - from) / GROUP_TURN_EASE_METRES;
  if (!(through > 0)) return undefined;
  const share = smooth(through);
  // The slope of `smooth`, and nought where it is held at 1.
  const shareRate =
    through < 1 ? (-Math.sign(offset) * 6 * through * (1 - through)) / GROUP_TURN_EASE_METRES : 0;
  const placed = smooth((straight + GROUP_TURN_ONTO_METRES - from) / GROUP_TURN_ONTO_METRES);

  // The centre: past the tip of the fold, along the line midway between the
  // way in and the way out, which points back from the turn.
  let midX = turn.outX - turn.inX;
  let midZ = turn.outZ - turn.inZ;
  const mid = Math.hypot(midX, midZ);
  midX /= mid;
  midZ /= mid;
  const centreX = turn.tipX - midX * GROUP_TURN_CENTRE_PAST_TIP_METRES;
  const centreZ = turn.tipZ - midZ * GROUP_TURN_CENTRE_PAST_TIP_METRES;
  const radius = Math.max(
    LEAST_RADIUS_METRES,
    GROUP_TURN_RADIUS_METRES - hand * lane * GROUP_TURN_LANE_SHARE,
  );

  // How far the lean is in: nought on the straight, whole on the arc.
  const leaning =
    smooth((offset + half + LEAN_EASE_METRES) / LEAN_EASE_METRES) *
    smooth((half + LEAN_EASE_METRES - offset) / LEAN_EASE_METRES);
  // `+ 0`: upright is `0`, never `-0`.
  const lean = hand * leaning * leanRound(speed, radius) + 0;

  // The way the rider goes: the way in, turned towards the way out by as
  // much of the whole turn as of the arc's odometer is ridden. To the right
  // is from `(x, z)` towards `(−z, x)`.
  const turned = Math.min(1, Math.max(0, (offset + half) / (2 * half)));
  const angle = hand * radians * turned;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const headingX = from >= half && offset > 0 ? turn.outX : turn.inX * cos - turn.inZ * sin;
  const headingZ = from >= half && offset > 0 ? turn.outZ : turn.inZ * cos + turn.inX * sin;
  // On the circle, its centre `radius` to the hand's side of the rider; and
  // before it and after it, straight on along the tangent there. The tangent
  // is ridden from the route's own place where its straight begins to the
  // arc's end, which is that far along the road less what the centre stands
  // short of the turning point: one steady pace for all of it.
  const short =
    offset < 0
      ? (turn.x - centreX) * turn.inX + (turn.z - centreZ) * turn.inZ
      : (centreX - turn.x) * turn.outX + (centreZ - turn.z) * turn.outZ;
  const run = straight - half;
  const pace = (straight - short) / run;
  const past = Math.max(0, from - half);
  const beyond = Math.sign(offset) * (Math.min(past, run) * pace + Math.max(0, past - run));
  const x = centreX + hand * headingZ * radius + headingX * beyond;
  const z = centreZ - hand * headingX * radius + headingZ * beyond;
  // Where that is across the route's own line, which runs to the turning
  // point along the way in, and from it along the way out.
  const wayX = offset < 0 ? turn.inX : turn.outX;
  const wayZ = offset < 0 ? turn.inZ : turn.outZ;
  const lateral = -(x - turn.x) * wayZ + (z - turn.z) * wayX;
  const out = smooth(past / run);
  return { x, z, headingX, headingZ, lean, lateral, share, shareRate, placed, out };
}

/** The lean a circle of `radius` asks at `speed`, held to {@link GROUP_TURN_LEAN_RADIANS}. */
function leanRound(speed: number, radius: number): number {
  if (!(speed > 0)) return 0;
  return Math.min(GROUP_TURN_LEAN_RADIANS, Math.atan((speed * speed) / (GRAVITY * radius)));
}
