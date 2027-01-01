// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Where the chase camera's eye stands across the road beside a parked car, and
 * since #4554 beside a moving one — #2396, the owner's comment of 2026-11-09
 * on #2378's round-5 screenshots: "the camera must not clip into an obstacle".
 *
 * The chase camera stands {@link CAMERA_BEHIND_RIDER_METRES} behind the rider
 * and follows them across the road (`scene.ts` §`cameraPose`, #499). A rider
 * who passes a parked car in the next lane, or who is drawn clear of one they
 * rode into (`obstacles.ts` §`clearOfParkedCars`), eases back into the car's
 * lane as soon as their own bicycle is past its front — and the camera, 4.5 m
 * behind, is then still beside the car, so it moves into the car's body: a
 * block of car colour fills the bottom of the frame. The rider has done
 * nothing wrong, so the RIDER is not moved: only the eye is.
 *
 * {@link eyeLateralBesideParkedCars} keeps the eye at least
 * {@link CAMERA_CAR_CLEARANCE_METRES} inside the road side of every parked car
 * it is alongside, eased in and out over {@link CAMERA_CAR_EASE_METRES} of the
 * eye's own travel, so it never jumps. Everywhere else it is the rider's own
 * lateral, which is exactly what the camera did before. The camera still
 * looks at the road on the rider's line (`scene.ts` §`cameraPose`), so the
 * rider stays in the frame, a little to one side, for the moment it takes the
 * eye to pass the car.
 *
 * ## And beside a moving car — #4554, ADR 0114 D-2.5
 *
 * A round's oncoming cars pass the eye in the other half of the road. The eye
 * is held the same {@link CAMERA_CAR_CLEARANCE_METRES} inside the road side of
 * each while it is alongside, whatever lateral it is asked for. The rider is
 * already drawn in the middle until a car's back has passed the eye
 * (`traffic.ts` §`clearOfTraffic`), so on a straight road this moves the eye
 * by centimetres; it is what holds should the rider's own lateral not.
 *
 * ## A drawing, and nothing else
 *
 * The eye's place decides nothing: no crash, no score, no grade. This module
 * imports only `obstacles.ts`' types and footprints and the cars' lane and
 * box, and `delivery-cannot-reach-trainer.test.ts` holds that for the whole
 * folder (ADR 0059 D-2). The camera's distance behind is written here, not
 * imported, and the test pins it to `camera.ts`, for `obstacles.ts`' reason:
 * that module imports `bicycle.ts`, and this one may reach nothing it does not
 * need.
 *
 * Nothing here formats a position into a string (CLAUDE.md §6, ADR 0004 D).
 */

import { MOVING_CAR_LANE_METRES, type OncomingInReach } from '../moving-cars';
import { PARKED_CAR_BOX } from '../parked-cars';
import { ROAD_SIDE } from '../racing-line';

import {
  footprintCorners,
  obstacleFootprint,
  sinceSetGoing,
  type Obstacle,
  type ObstacleState,
} from './obstacles';

/** How far behind the rider the chase camera's eye stands, metres: `camera.ts` §`CAMERA_BEHIND_METRES`, pinned by the test. */
export const CAMERA_BEHIND_RIDER_METRES = 4.5;

/**
 * How far in front of the eye nothing is drawn, metres: `camera.ts`
 * §`NEAR_PLANE_METRES`, pinned by the test. The eye is held clear from this
 * far behind a car's back, so the near plane never reaches into it.
 */
export const CAMERA_NEAR_PLANE_METRES = 0.5;

/**
 * The least distance from the eye to a parked car's road side, metres:
 * **1**, this project's own number. Past the near plane's half width at every
 * frame a device draws up to 21 : 9 (0.82 m), and enough that the car's side
 * stands at the edge of the frame rather than across its bottom.
 */
export const CAMERA_CAR_CLEARANCE_METRES = 1;

/**
 * How far the eye travels while it moves aside for a car, and back after it,
 * metres: **3**, a third of a second at 9 m/s. This project's own number.
 */
export const CAMERA_CAR_EASE_METRES = 3;

/** 0 below `from`, 1 above `to`, smooth between. */
function smoothStep(from: number, to: number, at: number): number {
  const share = Math.min(1, Math.max(0, (at - from) / (to - from)));
  return share * share * (3 - 2 * share);
}

/**
 * The eye's lateral offset, in metres right of the centre line, for a rider
 * `riderAlong` metres along the route drawn `riderLateral` metres right of it:
 * the rider's own, moved off any parked car the eye is alongside. @see the header
 *
 * A car pulling out (#2364) is drawn as a parked car, so it is a car here too,
 * where it has driven to by `state`'s tick and turned as it is drawn and met
 * (`obstacles.ts` §`obstacleFootprint`): the eye is held off the turned car's
 * own reach along and across the road. Given no `state` it is not met, as it
 * is drawn nowhere until it is set going. A slow car (#4556, ADR 0114 D-10.8)
 * is one too, where it is for `riderAlong`, the rider's drawn distance.
 *
 * `traffic` is the round's oncoming cars in reach at `riderAlong` (#4554,
 * `traffic.ts` §`DeliveryTraffic.oncomingAt`).
 */
export function eyeLateralBesideParkedCars(
  obstacles: readonly Obstacle[],
  riderAlong: number,
  riderLateral: number,
  state?: ObstacleState,
  traffic: readonly OncomingInReach[] = [],
): number {
  const eyeAlong = riderAlong - CAMERA_BEHIND_RIDER_METRES;
  let lateral = riderLateral;
  for (const [index, obstacle] of obstacles.entries()) {
    let since: number | undefined;
    if (obstacle.kind === 'parked-car' && obstacle.stands !== undefined) {
      since = 0;
    } else if (
      (obstacle.kind === 'car-pulling-out' || obstacle.kind === 'slow-car') &&
      state !== undefined
    ) {
      // It drives, so it is beside the eye where it has driven to.
      since = sinceSetGoing(obstacle, index, state, riderAlong);
    }
    if (since === undefined) continue;
    const footprint = obstacleFootprint(obstacle, since);
    const corners = footprintCorners(footprint);
    const alongs = corners.map(([along]) => along);
    const acrosses = corners.map(([, across]) => across);
    // #4556: a slow car drives on ahead of the eye, which closes on it at the rest.
    const closing = 1 - (obstacle.pace ?? 0);
    const beside = besideCar(Math.min(...alongs), Math.max(...alongs), eyeAlong, closing);
    if (beside === 0) continue;
    // The car's road side, and the eye's limit that far inside it.
    const onTheRight = footprint.across > 0;
    const limit = onTheRight
      ? Math.min(...acrosses) - CAMERA_CAR_CLEARANCE_METRES
      : Math.max(...acrosses) + CAMERA_CAR_CLEARANCE_METRES;
    const over = onTheRight ? Math.max(0, lateral - limit) : Math.min(0, lateral - limit);
    lateral -= beside * over;
  }
  // #4554: each oncoming car's road side, and the eye's limit inside it.
  const limit =
    ROAD_SIDE * (PARKED_CAR_BOX.halfWidth - MOVING_CAR_LANE_METRES + CAMERA_CAR_CLEARANCE_METRES);
  for (const { along, car } of traffic) {
    const { halfLength } = PARKED_CAR_BOX;
    const beside = besideCar(along - halfLength, along + halfLength, eyeAlong, 1 + car.pace);
    lateral += beside * ROAD_SIDE * Math.max(0, ROAD_SIDE * (limit - lateral));
  }
  return lateral;
}

/**
 * How far the eye at `eyeAlong` is moved aside for a car from `back` to
 * `front`, nought to one: wholly while it is alongside, or the near plane is.
 * `closing` is how far the two pass each other for each metre the eye travels,
 * so the ease is {@link CAMERA_CAR_EASE_METRES} of the eye's travel for either.
 */
function besideCar(back: number, front: number, eyeAlong: number, closing: number): number {
  const ease = CAMERA_CAR_EASE_METRES * closing;
  const near = back - CAMERA_NEAR_PLANE_METRES;
  return smoothStep(near - ease, near, eyeAlong) * (1 - smoothStep(front, front + ease, eyeAlong));
}
