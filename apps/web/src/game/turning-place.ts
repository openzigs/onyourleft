// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **A turning place at the end of a road that turns back** —
 * [#4796](https://github.com/openzigs/onyourleft/issues/4796).
 *
 * ## Why
 *
 * Where a route turns back at one point (`turnarounds.ts`) the drawn road is a
 * ribbon folded onto itself, and it stopped wherever the fold's last rows
 * fell: a straight edge cut on the slant across the carriageway at 172°, a
 * notched blob at 160°, and bare ground behind it. Nothing said "this road
 * ends here". Seen on the test tablet at the tip of an out-and-back on
 * 2026-12-24.
 *
 * ## What is drawn
 *
 * A round apron of tarmac about the tip of the fold: level with the road out
 * to {@link TURNING_PLACE_FLAT_METRES}, then down INTO the ground the frame
 * draws, its rim under it at {@link TURNING_PLACE_RIM_METRES}. Round, so it
 * reads as a place to turn; wider than the road, so it covers whatever edge
 * the fold left and gives a group room to go round (`group-turn.ts`); and
 * its camber goes into the ground, so there is ground up to it all the way
 * round and nothing of it hangs over the ground.
 *
 * - **Its level part follows the road**, each vertex at the road's height
 *   beside it, so on a climb the apron tilts with the carriageway and stands
 *   {@link TURNING_PLACE_LIFT_METRES} over it everywhere: a tyre's depth, not
 *   a step.
 * - **Its rim is laid under the ground each frame**, as a side street is laid
 *   on it (`nearby-streets.ts` §`layOnDrawnGround`): a share of the drawn
 *   ground's height, 1 at the rim and 0 on the level part.
 * - **A mapped street that goes on past the turn runs out from under it**
 *   (`nearby-streets.ts` §`fromATurningPlace`, {@link TURNING_PLACE_STREET_FROM_METRES}):
 *   there is no gap between the ridden road and the street, and no junction
 *   is made of it (`cross-streets.ts` §`leavesPastATurnaround`).
 *
 * ## Cost
 *
 * One side road a turnaround in the corridor, {@link TURNING_PLACE_TRIANGLES}
 * triangles, drawn by `three-renderer.ts` §`SideRoadBelt` in the road's own
 * material and its one draw call: no texture or material more, and no call
 * more where the frame has a side road already; where it has none, that belt's
 * call is one more. Built once a turnaround and kept.
 *
 * ⚠️ **A route ride only.** An open-world view turns round where the rider
 * pressed, in the middle of a street its graph draws on both ways
 * (`open-world/road.ts`); an apron there would be a roundabout nobody built.
 *
 * ⚠️ **And only while the road DRAWN ends there** ({@link goesOnWithin}).
 * Another pass of the route may ride on past the turn (hill repeats with
 * different turning points, a recording that steps back): a frame that draws
 * that road too has no end there and no apron across it. A frame that does
 * not, because that pass is further along the route than the corridor
 * reaches, draws a road that stops, and it ends as any other.
 *
 * Pure, and names no rendering library.
 */

import { distanceOnRoute, elevationAt, type RouteProfile } from '@onyourleft/domain';

import { TARMAC, type SideRoad } from './cross-streets';
import { VERGE_DROP_METRES } from './landform';
import { nearestOnDrawnRoad } from './road-grid';
import { ROAD_WIDTH_METRES, type CorridorOrigin } from './terrain';
import {
  distanceToRoadPiece,
  GOES_ON_WITHIN_METRES,
  turningPlaceTurns,
  type Turnaround,
} from './turnarounds';

/**
 * How far from the tip of the fold the apron is level with the road, in
 * metres: **5**. The furthest corner of the road past the tip of its fold is
 * 3.6 m from it at 172° to 180° and 4.1 m at 160° (`turning-place.test.ts`
 * holds it under 4.5 m), and the bar end of a group's outside rider goes
 * round 4.7 m from it (`group-turn.test.ts` holds it 0.3 m inside the edge).
 *
 * ⚠️ **Not the whole of the end at a turn nearer 150°**: at 151° the fold's
 * outside corner is 5.1 m from the tip, on the camber (#4805). Every turn
 * the issue is about, an out-and-back's, is 165° or sharper.
 */
export const TURNING_PLACE_FLAT_METRES = 5;

/**
 * How far from the tip the apron's rim is, in metres: **6.5**. The camber
 * falls 0.57 m over the metre and a half to it ({@link TURNING_PLACE_RIM_SINK_METRES}
 * under the ground), so on level ground the tarmac goes into the grass 5.7 m
 * from the tip: a camber and not a kerb.
 */
export const TURNING_PLACE_RIM_METRES = 6.5;

/**
 * How far over the road the level part stands, in metres: **0.02**. Enough
 * that it is the surface drawn, at any distance the fog lets it be seen from;
 * little enough that a wheel on it is not seen sunk in it.
 */
export const TURNING_PLACE_LIFT_METRES = 0.02;

/**
 * How far UNDER the drawn ground the rim is laid, in metres: **0.3**. The
 * apron's edge is where its camber goes into the ground, not a row of
 * vertices set on it.
 *
 * ⚠️ **Why the rim is not set on the ground.** It was, 3 cm over it, and the
 * ground came through the tarmac beside the road: a wedge of grass 0.2 m over
 * the apron where the rim crosses the road's edge (seen in the first picture
 * taken of it). A rim vertex over the carriageway has no ground under it and
 * took the ground of the one beside it, a verge's depth down, so the triangle
 * between the two passed under the verge's shoulder; and which vertices are
 * over the carriageway changes from frame to frame, because the far pass of
 * the fold is drawn moved towards the rider's (`terrain.ts`
 * §`towardTheRidersPass`). No rule on a rim set on the ground holds for every
 * frame. A rim under it does: the level part is over all the ground there
 * is, the camber falls from it through the ground wherever the ground is,
 * and the road's own verge covers it where the two meet.
 */
export const TURNING_PLACE_RIM_SINK_METRES = 0.3;

/**
 * How far from the tip a street that goes on past the turn is drawn from, in
 * metres: **4.5** — half a metre inside the level part's edge, so the street's
 * square end is under the apron and the street comes out through its camber.
 */
export const TURNING_PLACE_STREET_FROM_METRES = TURNING_PLACE_FLAT_METRES - 0.5;

/** How many sides the apron's rings have: **24**, 15° a side. */
const SIDES = 24;

/** The rings of the level part, metres from the tip, and the rim. */
const RINGS: readonly number[] = [
  TURNING_PLACE_FLAT_METRES / 2,
  TURNING_PLACE_FLAT_METRES,
  TURNING_PLACE_RIM_METRES,
];

/**
 * The triangles of one turning place: a fan and two rings of quads, **120**.
 *
 * @test-facing `turning-place.test.ts` holds the mesh to it: the cost the module note states.
 */
export const TURNING_PLACE_TRIANGLES = SIDES + (RINGS.length - 1) * SIDES * 2;

const NO_PLACES: readonly SideRoad[] = [];

const built = new WeakMap<RouteProfile, Map<Turnaround, SideRoad>>();

/**
 * The turning places on the stretch of road `[fromMetres, toMetres]` a frame
 * draws — #4796, as side roads: the same mesh draws them, the scenery keeps
 * off them, and `nearby-streets.ts` §`layOnDrawnGround` lays their rims.
 * The same objects every frame.
 */
export function turningPlacesAt(
  profile: RouteProfile,
  origin: CorridorOrigin,
  fromMetres: number,
  toMetres: number,
): readonly SideRoad[] {
  const turns = turningPlaceTurns(profile, origin);
  if (turns.length === 0) return NO_PLACES;
  const total: number = profile.totalDistance;
  let places: SideRoad[] | undefined;
  for (const turn of turns) {
    if (!drawnWithin(turn.along, fromMetres, toMetres, profile.loop ? total : 0)) continue;
    if (goesOnWithin(turn, fromMetres, toMetres, profile.loop ? total : 0)) continue;
    let ofRoute = built.get(profile);
    if (ofRoute === undefined) {
      ofRoute = new Map();
      built.set(profile, ofRoute);
    }
    let place = ofRoute.get(turn);
    if (place === undefined) {
      place = turningPlace(profile, origin, turn);
      ofRoute.set(turn, place);
    }
    (places ??= []).push(place);
  }
  return places ?? NO_PLACES;
}

/** Whether a place at `along` on the first lap is on `[from, to]`, an odometer's stretch, on any lap. */
function drawnWithin(along: number, from: number, to: number, lap: number): boolean {
  if (!(lap > 0)) return along >= from && along <= to;
  const first = along + Math.ceil((from - along) / lap) * lap;
  return first <= to;
}

/**
 * Whether the road drawn on `[from, to]`, an odometer's stretch, goes on past
 * `turn` on another pass, so that it is no end there.
 */
function goesOnWithin(turn: Turnaround, from: number, to: number, lap: number): boolean {
  return turn.beyond.some(
    (piece) =>
      distanceToRoadPiece(piece, turn.tipX, turn.tipZ) <= GOES_ON_WITHIN_METRES &&
      (drawnWithin(piece.from, from, to, lap) || drawnWithin(piece.to, from, to, lap)),
  );
}

/** One turnaround's apron. @see the module note */
function turningPlace(profile: RouteProfile, origin: CorridorOrigin, turn: Turnaround): SideRoad {
  const positions: number[] = [];
  const lifts: number[] = [];
  const shares: number[] = [];
  const indices: number[] = [];
  const tipRoad =
    (elevationAt(profile, distanceOnRoute(profile, turn.along)) as number) - origin.elevation;
  const vertex = (x: number, z: number, rim: boolean): number => {
    const near = nearestOnDrawnRoad(profile, origin, x, z, TURNING_PLACE_RIM_METRES + 2);
    // The road's height beside it: the nearest stretch's, the tip's where none is in reach.
    const road =
      near === undefined
        ? tipRoad
        : (elevationAt(profile, distanceOnRoute(profile, near.along)) as number) - origin.elevation;
    if (rim) {
      // Until a frame lays it: under where the ground beside a road is.
      positions.push(x, road - VERGE_DROP_METRES - TURNING_PLACE_RIM_SINK_METRES, z);
      lifts.push(-TURNING_PLACE_RIM_SINK_METRES);
      shares.push(1);
    } else {
      positions.push(x, road + TURNING_PLACE_LIFT_METRES, z);
      lifts.push(road + TURNING_PLACE_LIFT_METRES);
      shares.push(0);
    }
    return positions.length / 3 - 1;
  };
  const centre = vertex(turn.tipX, turn.tipZ, false);
  // Each ring in turn, so a rim vertex over the carriageway takes the ground
  // of the rim vertex beside it (`nearby-streets.ts` §`carryAlong`).
  const rings = RINGS.map((radius, ring) => {
    const first = positions.length / 3;
    for (let side = 0; side < SIDES; side += 1) {
      const angle = (side / SIDES) * 2 * Math.PI;
      vertex(
        turn.tipX + Math.cos(angle) * radius,
        turn.tipZ + Math.sin(angle) * radius,
        ring === RINGS.length - 1,
      );
    }
    return first;
  });
  for (let side = 0; side < SIDES; side += 1) {
    const next = (side + 1) % SIDES;
    const inner = rings[0] as number;
    indices.push(centre, inner + side, inner + next);
    for (let ring = 1; ring < rings.length; ring += 1) {
      const low = rings[ring - 1] as number;
      const high = rings[ring] as number;
      indices.push(low + side, high + side, high + next, low + side, high + next, low + next);
    }
  }
  const count = positions.length / 3;
  const colours = new Float32Array(count * 3);
  for (let at = 0; at < count; at += 1) colours.set(TARMAC, at * 3);
  return {
    junction: { along: turn.along, source: 'turning', arms: [] },
    mesh: {
      positions: Float32Array.from(positions),
      colours,
      // No wheel tracks or dust (#628): nobody rides one line round it.
      across: new Float32Array(count),
      indices: Uint32Array.from(indices),
    },
    // What the scenery keeps off: the tip, out to the rim all round. And the
    // same ground again from a point at each edge of the road, because the
    // road's own furniture only gives way to what is on ITS side of the
    // road (`roadside-safety.ts` §`onSide`), and a marker post stood in the
    // tarmac either side of the tip.
    segments: Float32Array.from([
      ...stubAt(turn, 0),
      ...stubAt(turn, ROAD_WIDTH_METRES / 2),
      ...stubAt(turn, -ROAD_WIDTH_METRES / 2),
    ]),
    halfWidths: Float32Array.from([
      TURNING_PLACE_RIM_METRES,
      TURNING_PLACE_RIM_METRES - ROAD_WIDTH_METRES / 2,
      TURNING_PLACE_RIM_METRES - ROAD_WIDTH_METRES / 2,
    ]),
    laid: {
      lifts: Float32Array.from(lifts),
      shares: Float32Array.from(shares),
      ground: new Float64Array(count).fill(Number.NaN),
    },
  };
}

/** A metre of the way in through the place `right` metres to the right of the tip: one segment. */
function stubAt(turn: Turnaround, right: number): readonly number[] {
  const x = turn.tipX - turn.inZ * right;
  const z = turn.tipZ + turn.inX * right;
  return [x - turn.inX * 0.5, z - turn.inZ * 0.5, x + turn.inX * 0.5, z + turn.inZ * 0.5];
}
