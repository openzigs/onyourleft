// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **Where a route turns back at one point** —
 * [#4796](https://github.com/openzigs/onyourleft/issues/4796).
 *
 * A recorded out-and-back turns round at one point of its line: the way out
 * and the way back are two straight chords that meet there, 172° apart on the
 * owner's. The drawn road gathers its last ten metres either side of that
 * point into a fold a few metres short of it (`terrain.ts`
 * §`drawnRoadPosition`), and three things read the fold as though it were a
 * bend:
 *
 * - the road stopped in whatever edge the fold left, with nothing to say it
 *   was an end (`turning-place.ts` draws one);
 * - the route's own street, mapped on past the turn, was read against a road
 *   whose heading swings through half a turn in a few metres, and came out as
 *   a junction's arm or as a fork by where its line happened to lie
 *   (`cross-streets.ts` §`leavingOf`, `nearby-streets.ts` §`fromATurningPlace`);
 * - a group's riders, each put across the road from its own place on the
 *   fold, were put on top of each other (`group-turn.ts`).
 *
 * This file finds the turn once a route, from the profile's own samples, so
 * all three read one answer — and whether another pass of the route rides on
 * past it, where it is no end of the road (§`roadEndTurns`).
 *
 * Pure: no clock, no `three`, no DOM. Cached per profile and origin.
 */

import type { GeographicPosition, RouteProfile } from '@onyourleft/domain';

import { roadSegmentsNear } from './road-grid';
import { sameOrigin } from './scatter';
import { sceneryAnchor } from './scenery-anchor';
import {
  drawnRoadPosition,
  localGroundPosition,
  ROAD_WIDTH_METRES,
  type CorridorOrigin,
} from './terrain';

/**
 * How far a route must turn between the sample before a step of its grid and
 * the sample after it to be a turnaround, in degrees: **150** — the angle past
 * which `terrain.ts` §`ribbonNormals` reads the road as doubling back rather
 * than bending (§`REVERSAL_COSINE`, #1996).
 *
 * All of it inside ONE step, ten metres of road: a turn at a point, or a
 * hairpin under 4 m in radius, whose two legs are less than a road's width
 * apart and whose drawn road folds as a turnaround's does. A hairpin a road
 * can go ROUND takes two steps or more, and is a bend.
 */
export const TURNAROUND_DEGREES = 150;

/**
 * How far past the tip of a fold, the way the road arrives, a stretch of the
 * drawn road is OTHER road and not the fold, in metres: **1**. Nothing of the
 * fold's own centreline is past its tip (`turnarounds.test.ts` holds it to a
 * millimetre), and a second lap's turn at the same place is not either, but
 * for the metre a recording is out by.
 */
const BEYOND_SLACK_METRES = 1;

/**
 * How far from the tip road beyond it is looked for, in metres: **56** — the
 * furthest off it a street's station is read ({@link pastATurnaround}'s
 * `reach`: 31.5 m, `nearby-streets.ts` §`NEARBY_STREET_HANDOVER_METRES` and
 * two of its steps), and that clearance again from there.
 */
const BEYOND_REACH_METRES = 56;

/**
 * How near the tip other road is for the turn to be no END of the road, in
 * metres: **8.5** — where that road's edge meets the level part of a turning
 * place (`turning-place.ts` §`TURNING_PLACE_FLAT_METRES`, 5 m).
 */
export const GOES_ON_WITHIN_METRES = 5 + ROAD_WIDTH_METRES / 2;

/** One place a route turns back at a single point. @see routeTurnarounds */
export interface Turnaround {
  /** The odometer of the turning point, on the first lap. */
  readonly along: number;
  /** The route's own turning point, local metres. */
  readonly x: number;
  readonly z: number;
  /**
   * Where the DRAWN road's centreline is at {@link along}: the tip of its
   * fold, some metres short of the route's point (`terrain.ts`
   * §`BEND_SMOOTHING_METRES`).
   */
  readonly tipX: number;
  readonly tipZ: number;
  /**
   * How far before the turning point, in metres of odometer, the route is
   * known to run straight to it: back to the sample its way in was read
   * from, between one step of the grid and two. The drawn road is not yet
   * gathered into the fold there.
   */
  readonly before: number;
  /** The same after it: on to the sample its way out was read to. */
  readonly after: number;
  /** The unit heading the route arrives on. */
  readonly inX: number;
  readonly inZ: number;
  /** The unit heading it leaves on. */
  readonly outX: number;
  readonly outZ: number;
  /** How far it turns, radians, between {@link TURNAROUND_DEGREES} and π. */
  readonly radians: number;
  /** `+1` where it turns to the rider's right (the normal's side), `−1` to the left. */
  readonly hand: 1 | -1;
  /**
   * The route's OTHER road past the tip, within {@link BEYOND_REACH_METRES} of
   * it: what is ridden there on another pass. Empty at the end of an
   * out-and-back. In route order.
   */
  readonly beyond: readonly RoadBeyond[];
}

/** One piece of the drawn road past a turnaround's tip. @see Turnaround.beyond */
export interface RoadBeyond {
  /** Its odometer on the first lap, from and to. */
  readonly from: number;
  readonly to: number;
  /** Its two ends, local metres. */
  readonly ax: number;
  readonly az: number;
  readonly bx: number;
  readonly bz: number;
}

const NONE: readonly Turnaround[] = [];

const found = new WeakMap<
  RouteProfile,
  { readonly origin: CorridorOrigin; readonly turns: readonly Turnaround[] }
>();

/**
 * Every turnaround of `profile`, in route order — #4796. @see the module note
 *
 * ⚠️ **Read across a step of the grid, not at a sample.** A profile is its
 * route sampled again every `resolution` metres (`packages/domain`
 * §`routeProfile`), so the point a recording turned at is a sample only by
 * luck: as a rule it lies INSIDE a step, and the profile has a short chord
 * across the turn with half the turn at each end of it. So the turn is read
 * between the chord before a step and the chord after it, and the turning
 * point is put back where the two meet: `f` of the way along the step, from
 * `step = f·in + (1 − f)·out`.
 *
 * A line's interior steps only: its two ends have no chord beyond them. A
 * lap's every step, the one across its joint too: an out-and-back ridden as
 * laps turns back at its start as it does at its far end.
 *
 * ⚠️ **Kept by the origin's VALUES, never by the object**: `GameView.tsx` asks
 * `terrain.ts` §`corridorOrigin` for one every frame, and a route ride's is a
 * new object each time. Compared as objects, the whole route was read again
 * for every rider of every frame, and `turning-place.ts` built its apron anew.
 */
export function routeTurnarounds(
  profile: RouteProfile,
  origin: CorridorOrigin,
): readonly Turnaround[] {
  const known = found.get(profile);
  if (known !== undefined && sameOrigin(known.origin, origin)) return known.turns;
  const turns = turnaroundsOf(profile, origin);
  found.set(profile, { origin, turns });
  return turns;
}

function turnaroundsOf(profile: RouteProfile, origin: CorridorOrigin): readonly Turnaround[] {
  const count = profile.positions.length;
  if (count < 4) return NONE;
  const resolution: number = profile.resolution;
  // A closed loop's last sample is its first (`packages/domain`
  // §`routeProfile`), so its grid is a ring of one sample fewer and every
  // step of it has a chord either side. A line's first and last steps do not.
  const ring = profile.loop ? count - 1 : 0;
  const at = (sample: number): Ground =>
    localGroundPosition(
      origin,
      profile.positions[ring > 0 ? (sample + ring) % ring : sample] as GeographicPosition,
    );
  const turns: Turnaround[] = [];
  const first = ring > 0 ? 0 : 1;
  const last = ring > 0 ? ring - 1 : count - 3;
  for (let step = first; step <= last; step += 1) {
    const turn = turnAcross(
      profile,
      origin,
      step * resolution,
      resolution,
      at(step - 1),
      at(step),
      at(step + 1),
      at(step + 2),
    );
    if (turn === undefined) continue;
    // A turning point ON a sample is read from the step before it and from
    // the step after it, as the same place; and a turn spread over two steps
    // is one turn. The sharper reading is kept.
    const before = turns[turns.length - 1];
    if (before !== undefined && turn.along - before.along < 2 * resolution) {
      if (turn.radians > before.radians) turns[turns.length - 1] = turn;
      continue;
    }
    turns.push(turn);
  }
  // And a lap's own joint, read from its last step and from its first.
  const ahead = turns[0];
  const behind = turns[turns.length - 1];
  if (
    ring > 0 &&
    ahead !== undefined &&
    behind !== undefined &&
    ahead !== behind &&
    ahead.along + ring * resolution - behind.along < 2 * resolution
  ) {
    if (behind.radians > ahead.radians) turns.shift();
    else turns.pop();
  }
  return turns.length === 0 ? NONE : turns;
}

type Ground = { readonly x: number; readonly z: number };

/**
 * The turnaround inside the step `from → to` of the grid, which begins at
 * odometer `odometer`, read from the chords `before → from` and `to → after`;
 * `undefined` where the route does not turn back there.
 */
function turnAcross(
  profile: RouteProfile,
  origin: CorridorOrigin,
  odometer: number,
  resolution: number,
  before: Ground,
  from: Ground,
  to: Ground,
  after: Ground,
): Turnaround | undefined {
  let inX = from.x - before.x;
  let inZ = from.z - before.z;
  let outX = after.x - to.x;
  let outZ = after.z - to.z;
  const arriving = Math.hypot(inX, inZ);
  const leaving = Math.hypot(outX, outZ);
  // A chord under half a step is two samples in one place, which has no heading.
  if (!(arriving > resolution / 2 && leaving > resolution / 2)) return undefined;
  inX /= arriving;
  inZ /= arriving;
  outX /= leaving;
  outZ /= leaving;
  const dot = inX * outX + inZ * outZ;
  if (!(dot < Math.cos((TURNAROUND_DEGREES * Math.PI) / 180))) return undefined;
  // How far along the step the turning point is, as a share of it:
  // `step = f·in + (1 − f)·out`, taken along the way in.
  const stride = (arriving + leaving) / 2;
  const come = ((to.x - from.x) * inX + (to.z - from.z) * inZ) / stride;
  const share = Math.min(1, Math.max(0, (come - dot) / (1 - dot)));
  const along = odometer + share * resolution;
  const tip = drawnRoadPosition(profile, origin, along);
  return {
    along,
    x: from.x + inX * share * stride,
    z: from.z + inZ * share * stride,
    tipX: tip.x,
    tipZ: tip.z,
    before: (1 + share) * resolution,
    after: (2 - share) * resolution,
    inX,
    inZ,
    outX,
    outZ,
    radians: Math.acos(Math.max(-1, dot)),
    // The right of the heading `(x, z)` is `(−z, x)` (`terrain.ts` §`drawnRoadFrame`).
    hand: -inZ * outX + inX * outZ >= 0 ? 1 : -1,
    beyond: roadPastTheTip(profile, origin, tip, inX, inZ),
  };
}

/** @see Turnaround.beyond */
function roadPastTheTip(
  profile: RouteProfile,
  origin: CorridorOrigin,
  tip: Ground,
  inX: number,
  inZ: number,
): readonly RoadBeyond[] {
  const near: number[] = [];
  const road = roadSegmentsNear(profile, origin, tip.x, tip.z, BEYOND_REACH_METRES, near);
  const { points, step, total } = road;
  const pieces: RoadBeyond[] = [];
  for (const segment of [...new Set(near)].sort((a, b) => a - b)) {
    const [ax, az, bx, bz] = points.subarray(segment * 2, segment * 2 + 4) as unknown as [
      number,
      number,
      number,
      number,
    ];
    const ahead = (x: number, z: number): number => (x - tip.x) * inX + (z - tip.z) * inZ;
    if (Math.max(ahead(ax, az), ahead(bx, bz)) <= BEYOND_SLACK_METRES) continue;
    const from = segment * step;
    const piece = { from, to: Math.min(total, from + step), ax, az, bx, bz };
    if (distanceToRoadPiece(piece, tip.x, tip.z) <= BEYOND_REACH_METRES) pieces.push(piece);
  }
  return pieces;
}

/** How far `(x, z)` is from `piece`, metres. */
export function distanceToRoadPiece(piece: RoadBeyond, x: number, z: number): number {
  const dx = piece.bx - piece.ax;
  const dz = piece.bz - piece.az;
  const span = dx * dx + dz * dz;
  const t =
    span > 0 ? Math.min(1, Math.max(0, ((x - piece.ax) * dx + (z - piece.az) * dz) / span)) : 0;
  return Math.hypot(x - piece.ax - dx * t, z - piece.az - dz * t);
}

/**
 * How far `(x, z)` is from the route's other road past `turn`'s tip, metres;
 * `Infinity` where there is none. @see Turnaround.beyond
 */
export function distanceToRoadBeyond(turn: Turnaround, x: number, z: number): number {
  let least = Number.POSITIVE_INFINITY;
  for (const piece of turn.beyond) least = Math.min(least, distanceToRoadPiece(piece, x, z));
  return least;
}

/**
 * The turnarounds of a route ride, and none of an open-world view, which
 * turns round where the rider pressed, in the middle of a street its graph
 * draws on both ways (`open-world/road.ts`). What a group goes round
 * (`group-turn.ts`: on a turning place, or on the road that goes on), and
 * where a turning place may be drawn (`turning-place.ts`).
 *
 * ⚠️ **Not every one is an end of the road**: @see roadEndTurns.
 */
export function turningPlaceTurns(
  profile: RouteProfile,
  origin: CorridorOrigin,
): readonly Turnaround[] {
  return sceneryAnchor(profile) === undefined ? routeTurnarounds(profile, origin) : NONE;
}

const ends = new WeakMap<readonly Turnaround[], readonly Turnaround[]>();

/**
 * Those of {@link turningPlaceTurns} that ARE an end of the road: no other
 * pass of the route rides on within {@link GOES_ON_WITHIN_METRES} past the
 * tip. The mapped street is read against the whole route, so it is only let
 * up to a road's end here.
 *
 * ⚠️ **Why.** Hill repeats with different turning points, going back for
 * something and a recording that steps back 20 m all turn back in the MIDDLE
 * of ridden road. Taken for ends, they put a patch of mapped street on the
 * carriageway ahead of the rider, and lost a side street's junction there.
 */
export function roadEndTurns(profile: RouteProfile, origin: CorridorOrigin): readonly Turnaround[] {
  const turns = turningPlaceTurns(profile, origin);
  if (turns.length === 0) return NONE;
  let known = ends.get(turns);
  if (known === undefined) {
    known = turns.filter(
      (turn) => distanceToRoadBeyond(turn, turn.tipX, turn.tipZ) > GOES_ON_WITHIN_METRES,
    );
    ends.set(turns, known);
  }
  return known;
}

/**
 * Whether `(x, z)` is past the end of the road at one of `turns`: beyond its
 * tip the way the road arrives there, and within `reach` metres of the tip.
 * A point there is nearest the road at its fold, whose heading swings through
 * half a turn in a few metres, so nothing read against the road's heading
 * there means anything.
 */
export function pastATurnaround(
  turns: readonly Turnaround[],
  x: number,
  z: number,
  reach: number,
): Turnaround | undefined {
  for (const turn of turns) {
    const dx = x - turn.tipX;
    const dz = z - turn.tipZ;
    if (dx * turn.inX + dz * turn.inZ >= 0 && dx * dx + dz * dz <= reach * reach) return turn;
  }
  return undefined;
}

/**
 * The turnaround of `turns` whose turning point is within `reach` metres of
 * odometer `along` on a line, or of its place on the lap on a loop; the
 * nearest where there are two. `undefined` where there is none.
 */
export function turnaroundNear(
  profile: RouteProfile,
  turns: readonly Turnaround[],
  along: number,
  reach: number,
): { readonly turn: Turnaround; readonly offset: number } | undefined {
  if (turns.length === 0) return undefined;
  const total: number = profile.totalDistance;
  let best: { turn: Turnaround; offset: number } | undefined;
  for (const turn of turns) {
    let offset = along - turn.along;
    if (profile.loop && total > 0) {
      offset -= Math.round(offset / total) * total;
    }
    if (Math.abs(offset) > reach) continue;
    if (best === undefined || Math.abs(offset) < Math.abs(best.offset)) best = { turn, offset };
  }
  return best;
}
