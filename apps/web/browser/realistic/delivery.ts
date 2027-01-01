// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * A Delivery round's worst case on the owner's realistic page — #1815, for
 * the two village ceilings (`realistic-budget.ts`
 * §`REALISTIC_VILLAGE_DRAW_CALLS` and §`DELIVERY_VILLAGE_DRAW_CALLS`).
 *
 * `?delivery=N` hands every frame N parcels, N house markers and N obstacles,
 * every obstacle kind among them, on the road ahead of the rider: what
 * `port.ts` §`SceneFrame.delivery` carries on a ride running a round (#1816), drawn by
 * the product's own `three-renderer.ts` §`DeliveryBelt`. #1814 measured the
 * belt at three calls whatever the count, so the worst case is every kind in
 * view at once, which no single throw needs and which this always is.
 *
 * ⚠️ **Placements, not a round.** Nothing here throws, picks a house or moves
 * an obstacle: a call costs the same wherever its instances stand, and the
 * belt is not frustum-culled. The pieces stand where a by-eye look can find
 * them — the markers beside the road, the parcels above its verge and the
 * obstacles on it — and follow the rider, so a five-minute ride on the tablet
 * carries the round for all five.
 */

import type {
  DeliveryInView,
  DeliveryMarkerKind,
  DeliveryObstacleKind,
  DeliveryPiece,
  SceneFrame,
} from '../../src/game/port';
import {
  MOVING_CARS_MAX,
  oncomingCarAlong,
  type OncomingInReach,
} from '../../src/game/moving-cars';
import type { CorridorPoint } from '../../src/game/terrain';

/** Where the first of each piece stands, ahead of the rider, in metres. */
export const DELIVERY_AHEAD_METRES = 10;

/** How far apart each piece of a kind stands along the road, in metres. */
export const DELIVERY_SPACING_METRES = 2;

/**
 * Every obstacle kind, in turn. `port.ts` §`DeliveryObstacleKind`. #2367: the
 * moving hazards (#2364) among them, so the page draws the hardest level's
 * kinds (levels 3 to 6 bring them in).
 */
const KINDS: readonly DeliveryObstacleKind[] = [
  'bin',
  'trolley',
  'cone',
  'parked-car',
  'dog',
  'car-pulling-out',
  'oncoming-rider',
  'slow-car',
];

/** #2367: every marker kind, in turn (#2365's mailbox and no-delivery among them). */
const MARKER_KINDS: readonly DeliveryMarkerKind[] = ['house', 'mailbox', 'no-delivery'];

/** The centreline point nearest `along`, and the road's heading there. */
function onRoad(
  centre: readonly CorridorPoint[],
  along: number,
): { readonly at: CorridorPoint; readonly headingX: number; readonly headingZ: number } {
  let index = 0;
  for (let at = 1; at < centre.length; at += 1) {
    const point = centre[at] as CorridorPoint;
    if (Math.abs(point.along - along) < Math.abs((centre[index] as CorridorPoint).along - along)) {
      index = at;
    }
  }
  const at = centre[index] as CorridorPoint;
  const from = centre[Math.max(0, index - 1)] as CorridorPoint;
  const to = centre[Math.min(centre.length - 1, index + 1)] as CorridorPoint;
  const dx = to.x - from.x;
  const dz = to.z - from.z;
  const length = Math.hypot(dx, dz);
  return { at, headingX: length > 0 ? dx / length : 0, headingZ: length > 0 ? dz / length : 1 };
}

/**
 * `count` of each Delivery piece on `frame`'s road, the first
 * {@link DELIVERY_AHEAD_METRES} ahead of `riderAlong` (the odometer, as
 * `CorridorPoint.along` is) and each {@link DELIVERY_SPACING_METRES} on.
 * Across the road along its normal `(−headingZ, headingX)`, positive to the
 * rider's right, as `delivery/in-view.ts` places a piece.
 */
export function deliveryAhead(
  frame: Pick<SceneFrame, 'corridor'>,
  riderAlong: number,
  count: number,
): DeliveryInView {
  const { centre } = frame.corridor;
  if (centre.length === 0 || count <= 0) return { parcels: [], markers: [], obstacles: [] };
  const piece = (index: number, across: number, up: number): DeliveryPiece => {
    const { at, headingX, headingZ } = onRoad(
      centre,
      riderAlong + DELIVERY_AHEAD_METRES + DELIVERY_SPACING_METRES * index,
    );
    return {
      x: at.x - headingZ * across,
      y: at.y + up,
      z: at.z + headingX * across,
      yaw: Math.atan2(headingX, headingZ),
    };
  };
  const each = Array.from({ length: count }, (_, index) => index);
  return {
    parcels: each.map((index) => piece(index, 3, 1.1)),
    markers: each.map((index) => ({
      ...piece(index, 6, 0),
      kind: MARKER_KINDS[index % MARKER_KINDS.length] as DeliveryMarkerKind,
    })),
    // #2847: each with its place on the round, as a round's obstacles carry
    // one, so the cars among them wear their bodies and paints, not all the first.
    obstacles: each.map((index) => ({
      ...piece(index, -1.5, 0),
      kind: KINDS[index % KINDS.length] as DeliveryObstacleKind,
      index,
    })),
  };
}

/** How far ahead of the rider the first moving car is, and how far apart they are, metres. */
const TRAFFIC_AHEAD_METRES = 16;
const TRAFFIC_SPACING_METRES = 14;

/**
 * The most oncoming cars a round's frame draws (`moving-cars.ts`
 * §`MOVING_CARS_MAX`), all in the camera's view ahead of a rider at
 * `riderAlong` — #4554. ⚠️ **Placements, not a plan**, as {@link deliveryAhead}'s
 * are: the fixture level's own road has no car near the held frame. The scene
 * and the belt draw them as they draw a round's.
 */
export function trafficAhead(riderAlong: number): readonly OncomingInReach[] {
  return Array.from({ length: MOVING_CARS_MAX }, (_, index) => {
    const pace = 1.5;
    const ahead = TRAFFIC_AHEAD_METRES + TRAFFIC_SPACING_METRES * index;
    const car = { meeting: riderAlong + ahead / (1 + pace), pace, key: 7_919 * (index + 1) };
    return { car, along: oncomingCarAlong(car, riderAlong), travelled: ahead, curvature: 0 };
  });
}
