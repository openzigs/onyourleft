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
 * all three read one answer.
 *
 * Pure: no clock, no `three`, no DOM. Cached per profile and origin.
 */

import type { GeographicPosition, RouteProfile } from '@onyourleft/domain';

import { sameOrigin } from './scatter';
import { sceneryAnchor } from './scenery-anchor';
import { drawnRoadPosition, localGroundPosition, type CorridorOrigin } from './terrain';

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
  };
}

/**
 * The turnarounds of a route that are drawn as an END of its road, with a
 * turning place (`turning-place.ts`): every one of a route ride, and none of
 * an open-world view, which turns round where the rider pressed, in the
 * middle of a street its graph draws on both ways (`open-world/road.ts`).
 */
export function turningPlaceTurns(
  profile: RouteProfile,
  origin: CorridorOrigin,
): readonly Turnaround[] {
  return sceneryAnchor(profile) === undefined ? routeTurnarounds(profile, origin) : NONE;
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
