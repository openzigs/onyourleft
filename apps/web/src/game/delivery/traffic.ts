// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * A Delivery round's traffic: which of the ordinary ride's moving cars a round
 * has, and where the rider is drawn while one passes — #4553, phase 1 of
 * ADR 0114, accepted by the owner on 2026-12-17, and drawn since #4554, phase 2.
 *
 * ## Scenery, and the rider is drawn clear of it (D-1)
 *
 * The cars are `moving-cars.ts`' own, at its rates and by its rules. They
 * score nothing, warn of nothing and are heard by nobody, and no module that
 * decides a round reads this one: `ride-round.ts` steps the same round with
 * traffic and without. A car that can cost a point is an obstacle
 * (`obstacles.ts`), shows lights and is announced; none here does either.
 *
 * ## Delivery only drops cars (D-2)
 *
 * On an ordinary ride the rider keeps to their own half. A Delivery rider
 * steers across the whole road, and shares it with obstacles and parcels. So a
 * car the model places is dropped, whole and for the round, where at any
 * drawn distance:
 *
 * - **an obstacle's stretch** (D-2.2): its box would be between the camera's
 *   eye and the far end of the obstacle's reach (`obstacles.ts`
 *   §`obstacleReach`) from when the rider comes within the obstacle's sight
 *   distance until the eye has passed it;
 * - **a parcel stop** (D-2.3): an oncoming car's box would be between the eye
 *   and the far end of the throw window of a house on the oncoming side while
 *   the rider is in that window or {@link TRAFFIC_HOUSE_LEAD_METRES} short of
 *   it; and a crossing car's junction is in any house's window or lead, on
 *   either side. A house that must NOT get a parcel (#2365) is kept clear the
 *   same way: a car would hide the sign that says not to throw;
 * - **the rider drawn clear** (D-1.3): the ease below would put the rider in
 *   an obstacle's reach, or its box would still come within `moving-cars.ts`
 *   §`MOVING_CAR_CLEAR_METRES` of the rider's middle in some lane — its
 *   straight box on a tight left-hand bend, or on a road that comes back
 *   beside itself;
 * - **the route's own end**: it would come onto the route, or leave it, while
 *   the rider is eased for it, so the rider would move for a car not there.
 *
 * It never adds a car or moves one (D-2.6).
 *
 * ## The ease (D-1.3)
 *
 * The left lane is inside an oncoming car's box. {@link clearOfTraffic} draws
 * a rider steering there in the middle lane from before the car reaches them
 * until its back has passed the camera's eye, and back out after. The lane they
 * steer to is theirs and is kept, and so is where the obstacles meet them:
 * this is a drawing, as `obstacles.ts` §`clearOfParkedCars`' is.
 *
 * ## A function of the drawn distance (D-3)
 *
 * What is dropped follows from the route, its scenery seed and what the round
 * placed at its start. Where a car is, and the ease, follow from the rider's
 * drawn distance and steered lateral. Nothing here reads a tick, a frame
 * count or what a frame before drew. A verdict is worked out once a car and
 * kept with the round's {@link DeliveryTraffic}; keeping it changes no answer.
 *
 * ## Who asks (#4554)
 *
 * `GameView`, once a round for its {@link deliveryTraffic} and once a frame for
 * the oncoming cars there: it hands them to `scene.ts`
 * (§`SceneInput.roundTraffic`), draws the rider where {@link clearOfTraffic}
 * says and holds the camera's eye off them (`camera-clear.ts`). Nothing asks
 * for the crossing cars yet; that is phase 3 (#4555).
 *
 * ⚠️ **Location data** (ADR 0004 D): nothing here formats a message.
 */

import type { RouteProfile } from '@onyourleft/domain';

import type { Junction } from '../cross-streets';
import {
  MOVING_CAR_CLEAR_METRES,
  MOVING_CAR_DRAW_METRES,
  MOVING_CAR_LANE_METRES,
  crossingCarsInReach,
  oncomingCarAlong,
  oncomingCarsInReach,
  outsideMovingCar,
  riderWhenAt,
  type CrossingCar,
  type CrossingInReach,
  type OncomingCar,
  type OncomingInReach,
  type RiderLateralAt,
  type TrafficSettingAt,
} from '../moving-cars';
import { PARKED_CAR_BOX } from '../parked-cars';
import { ROAD_SIDE } from '../racing-line';
import type { TownAt } from '../scenery-cyclists';
import { drawnRoadFrame, type CorridorOrigin } from '../terrain';

import { CAMERA_BEHIND_RIDER_METRES } from './camera-clear';
import { LOW_LIGHT_REVEAL_METRES } from './in-view';
import {
  AVOIDABLE_FASTEST_METRES_PER_SECOND,
  RIDER_AHEAD_METRES,
  RIDER_BEHIND_METRES,
  obstacleReach,
  obstacleSightMetres,
} from './obstacles';
import type { DeliveryRide } from './ride-round';
import { LANE_CHANGE_SECONDS, LANE_OFFSETS_METRES } from './steer';
import { ASSISTED_THROW_SCALE } from './throw';

/**
 * How far short of a house's throw window no car stands between the rider and
 * the house, metres: **40**, `in-view.ts` §`LOW_LIGHT_REVEAL_METRES`, the
 * distance a marker shows from in rain or at dusk (ADR 0114 D-2.3).
 */
export const TRAFFIC_HOUSE_LEAD_METRES = LOW_LIGHT_REVEAL_METRES;

/**
 * How far the drawn rider rides while they are eased one lane over, metres:
 * **4.8**, a lane change's own time at the fastest avoidable speed, so at
 * 12 m/s the rider moves across the road at a lane change's own speed
 * (`lanes.ts` §`SIDEWAYS_METRES_PER_SECOND`) and below it more gently.
 */
export const TRAFFIC_EASE_METRES = LANE_CHANGE_SECONDS * AVOIDABLE_FASTEST_METRES_PER_SECOND;

/**
 * How far ahead of the rider a car's middle is when the ease is finished,
 * metres: its nose is still `moving-cars.ts` §`MOVING_CAR_CLEAR_METRES` from
 * the bicycle's front wheel. A distance, so it holds at any speed and pace.
 */
export const TRAFFIC_HOLD_AHEAD_METRES =
  PARKED_CAR_BOX.halfLength + RIDER_AHEAD_METRES + MOVING_CAR_CLEAR_METRES;

/** How far behind the rider a car's middle is when its back has passed the camera's eye, metres. */
export const TRAFFIC_HOLD_BEHIND_METRES = CAMERA_BEHIND_RIDER_METRES + PARKED_CAR_BOX.halfLength;

/** The road a round's traffic drives on, as `moving-cars.ts` reads it. */
export interface TrafficRoad {
  readonly profile: RouteProfile;
  readonly origin: CorridorOrigin;
  /** The ride's scenery seed (`scatter.ts` §`scatterSeed`), never the round's. */
  readonly seed: number;
  readonly setting: TrafficSettingAt;
  readonly town: TownAt;
  /**
   * The line an ordinary ride is drawn on, across the road. The model drops a
   * car the line would meet, and a round adds none back, though its rider is
   * steered.
   */
  readonly lineAt: RiderLateralAt;
}

/** What a round placed at its start that its traffic keeps off. */
export type RoundPlacement = Pick<
  DeliveryRide,
  'obstacles' | 'targets' | 'noDeliveryTargets' | 'throwWindow' | 'widerWindows'
>;

/** A round's traffic. @see deliveryTraffic */
export interface DeliveryTraffic {
  /** The oncoming cars in reach of a rider drawn at `rider`, nearest first. */
  readonly oncomingAt: (rider: number) => readonly OncomingInReach[];
  /** The crossing cars in reach, nearest first, at the route's mapped `junctions`. */
  readonly crossingAt: (
    rider: number,
    junctions: readonly Junction[],
  ) => readonly CrossingInReach[];
}

/**
 * A stretch no car's box may be on: from the camera's eye to `end`, while the
 * rider is drawn from `from` to `until`. Metres along the route.
 */
interface ClearStretch {
  readonly from: number;
  readonly until: number;
  readonly end: number;
}

/** A car's box along the road: its middle `base + rate · rider`, `half` metres either way. */
interface BoxAlong {
  readonly base: number;
  readonly rate: number;
  readonly half: number;
}

/**
 * Whether `box` is on `stretch` at any rider distance from `from` to `to`.
 * Its middle is linear in the rider's distance, at a rate of nought or less,
 * so each side of the question holds from one distance on or up to one.
 */
function comesOnto(box: BoxAlong, stretch: ClearStretch, from = -Infinity, to = Infinity): boolean {
  const { base, rate, half } = box;
  // Its near end at or short of the stretch's far end...
  const short = base - half - stretch.end;
  if (rate === 0 && short > 0) return false;
  const nears = rate === 0 ? -Infinity : short / -rate;
  // ...and its far end not yet behind the eye.
  const leaves = (base + half + CAMERA_BEHIND_RIDER_METRES) / (1 - rate);
  return Math.max(from, stretch.from, nears) <= Math.min(to, stretch.until, leaves);
}

/** The rider's distances from first easing for `car` to being back in their lane. */
function easeOf(car: OncomingCar): { readonly from: number; readonly to: number } {
  const closing = 1 + car.pace;
  return {
    from: car.meeting - TRAFFIC_HOLD_AHEAD_METRES / closing - TRAFFIC_EASE_METRES,
    to: car.meeting + TRAFFIC_HOLD_BEHIND_METRES / closing + TRAFFIC_EASE_METRES,
  };
}

/** How far over a rider at `rider` is eased for `car`: nought in their lane, one in the middle. */
function easedShare(car: OncomingCar, rider: number): number {
  const ease = easeOf(car);
  const share = Math.min(rider - ease.from, ease.to - rider) / TRAFFIC_EASE_METRES;
  return Math.min(1, Math.max(0, share));
}

/** How far over the nearest of `cars` has a rider at `rider` eased. @see easedShare */
function mostEased(cars: readonly OncomingInReach[], rider: number): number {
  let share = 0;
  for (const { car } of cars) share = Math.max(share, easedShare(car, rider));
  return share;
}

/**
 * Where a rider drawn at `rider` along the route is drawn across it, metres
 * right of the centre line, for one steered to `steered` — ADR 0114 D-1.3:
 * `steered`, but in the other half moved to the middle as each of `cars`
 * passes. `cars` are {@link DeliveryTraffic.oncomingAt}'s at that distance.
 */
export function clearOfTraffic(
  cars: readonly OncomingInReach[],
  rider: number,
  steered: number,
): number {
  if (steered * ROAD_SIDE >= 0) return steered;
  return steered * (1 - mostEased(cars, rider));
}

/** How far on {@link trafficSway} looks to read the ease's slope, metres. */
const SWAY_STEP_METRES = 0.1;

/**
 * How fast the rider {@link clearOfTraffic} draws is moving across the road,
 * metres a second, positive to the right, for one riding at `speed` and
 * steered across at `steering` (`lanes.ts` §`sidewaysSpeedOf`): what the drawn
 * bicycle turns and leans into, so that it does not slide (#2456).
 *
 * Two parts. The ease's own; and the steering's, less the share of it the ease
 * holds back in the other half, so a lane change pressed while the rider is
 * held in the middle, which moves them nowhere, leans them nowhere.
 */
export function trafficSway(
  cars: readonly OncomingInReach[],
  rider: number,
  steered: number,
  steering: number,
  speed: number,
): number {
  const here = clearOfTraffic(cars, rider, steered);
  const next = clearOfTraffic(cars, rider + SWAY_STEP_METRES, steered);
  // In the middle, it is the half they are steering into that says.
  const across = (steered === 0 ? steering : steered) * ROAD_SIDE;
  const held = across < 0 ? mostEased(cars, rider) : 0;
  return steering * (1 - held) + ((next - here) / SWAY_STEP_METRES) * speed;
}

/** How near along the road a car is swept at the fine step, metres, and the two steps. */
const SWEEP_NEAR_METRES = 15;
const SWEEP_FINE_METRES = 0.25;
const SWEEP_COARSE_METRES = 1;

/**
 * Whether `car`'s box, in plan, keeps `moving-cars.ts`
 * §`MOVING_CAR_CLEAR_METRES` from the rider's middle in every lane while it is
 * drawn. In the left lane it is asked only where the rider is not wholly eased
 * out of it, and there of the lane itself, further over than they are drawn.
 */
function clearOfRider(road: TrafficRoad, car: OncomingCar): boolean {
  const { profile, origin } = road;
  const reach = MOVING_CAR_DRAW_METRES / (1 + car.pace);
  for (let rider = car.meeting - reach; rider <= car.meeting + reach;) {
    const along = oncomingCarAlong(car, rider);
    const near = Math.abs(along - rider) <= SWEEP_NEAR_METRES;
    const here = drawnRoadFrame(profile, origin, rider);
    const there = drawnRoadFrame(profile, origin, along);
    if (here !== undefined && there !== undefined) {
      const lane = -ROAD_SIDE * MOVING_CAR_LANE_METRES;
      // Forward along the route is the normal turned back a quarter (`terrain.ts`).
      const pose = {
        x: there.x + there.normalX * lane,
        z: there.z + there.normalZ * lane,
        ux: -there.normalZ,
        uz: there.normalX,
      };
      const eased = easedShare(car, rider) === 1;
      for (const offset of LANE_OFFSETS_METRES) {
        if (eased && offset * ROAD_SIDE < 0) continue;
        const x = here.x + here.normalX * offset;
        const z = here.z + here.normalZ * offset;
        if (outsideMovingCar(pose, x, z) < MOVING_CAR_CLEAR_METRES) return false;
      }
    }
    rider += near ? SWEEP_FINE_METRES : SWEEP_COARSE_METRES;
  }
  return true;
}

/**
 * A round's traffic on `road`: `moving-cars.ts`' cars less every one
 * `round`'s obstacles, houses or rider rule out. Made once a round, from what
 * it placed at its start. @see the header
 */
export function deliveryTraffic(road: TrafficRoad, round: RoundPlacement): DeliveryTraffic {
  const { profile, origin, seed, setting, town, lineAt } = road;
  const lengthMetres = profile.totalDistance;
  const obstacles: readonly ClearStretch[] = round.obstacles.map((obstacle) => {
    const end = obstacleReach(obstacle).to;
    return {
      from: obstacle.along - obstacleSightMetres(obstacle),
      until: end + CAMERA_BEHIND_RIDER_METRES,
      end,
    };
  });
  /** Where the rider may be beside each obstacle. */
  const beside = round.obstacles.map((obstacle) => {
    const reach = obstacleReach(obstacle);
    return { from: reach.from - RIDER_AHEAD_METRES, to: reach.to + RIDER_BEHIND_METRES };
  });
  const after = round.throwWindow.afterMetres * (round.widerWindows ? ASSISTED_THROW_SCALE : 1);
  const houses = [...round.targets, ...round.noDeliveryTargets].map((target) => ({
    side: target.side,
    from: target.distance - round.throwWindow.beforeMetres - TRAFFIC_HOUSE_LEAD_METRES,
    until: target.distance + after,
    end: target.distance + after,
  }));
  const oncomingSide = houses.filter((house) => house.side === -ROAD_SIDE);

  const keepsOncoming = (car: OncomingCar): boolean => {
    const box = {
      base: car.meeting * (1 + car.pace),
      rate: -car.pace,
      half: PARKED_CAR_BOX.halfLength,
    };
    if (obstacles.some((stretch) => comesOnto(box, stretch))) return false;
    if (oncomingSide.some((stretch) => comesOnto(box, stretch))) return false;
    const ease = easeOf(car);
    if (beside.some((each) => ease.from <= each.to && ease.to >= each.from)) return false;
    if (
      !profile.loop &&
      (oncomingCarAlong(car, ease.from) > lengthMetres || oncomingCarAlong(car, ease.to) < 0)
    ) {
      return false;
    }
    return clearOfRider(road, car);
  };
  const keepsCrossing = (car: CrossingCar, junction: number): boolean => {
    if (houses.some((house) => junction >= house.from && junction <= house.end)) return false;

    const box = {
      base: junction + (car.before + car.after) / 2,
      rate: 0,
      half: (car.after - car.before) / 2,
    };
    const from = riderWhenAt(car, junction, car.enter);
    const to = riderWhenAt(car, junction, car.clear);
    return !obstacles.some((stretch) => comesOnto(box, stretch, from, to));
  };

  // Each verdict is its car's own, whenever it is asked for: a car is named by
  // where it meets the rider, or by its junction, on their lap.
  const oncomingKept = new Map<number, boolean>();
  const crossingKept = new Map<number, boolean>();
  return {
    oncomingAt: (rider) =>
      oncomingCarsInReach(profile, origin, seed, setting, town, lineAt, rider).filter(({ car }) => {
        let kept = oncomingKept.get(car.meeting);
        if (kept === undefined) {
          kept = keepsOncoming(car);
          oncomingKept.set(car.meeting, kept);
        }
        return kept;
      }),
    crossingAt: (rider, junctions) =>
      crossingCarsInReach({ profile, origin }, seed, setting, town, junctions, rider).filter(
        ({ car, junction }) => {
          let kept = crossingKept.get(junction);
          if (kept === undefined) {
            kept = keepsCrossing(car, junction);
            crossingKept.set(junction, kept);
          }
          return kept;
        },
      ),
  };
}
