// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * What a Delivery frame draws: the parcels in flight, a marker on each house
 * still on the round, and the obstacles, placed in the corridor's local
 * metres — #1814, resting on the owner's ruling DL6b of 2026-10-27 (epic
 * #1803), recorded as ADR 0059 D-3.
 *
 * `three-renderer.ts` §`DeliveryBelt` draws what this returns, read from
 * `port.ts` §`SceneFrame.delivery`, in at most three calls whatever the
 * count: one instanced call each for the parcels, the markers and the
 * obstacles. This module decides **where** each piece is and nothing about
 * how it looks.
 *
 * ## Only what the round still holds
 *
 * - **A marker stands on a house only while it is expecting a parcel**
 *   (`round.ts` §`HouseOutcome`): the frame after a delivery or a miss is
 *   recorded, its marker is gone. The renderer is handed nothing for it.
 * - **A parcel is drawn only while it is in flight** (`throw.ts`
 *   §`ThrowState.inFlight`): the step that lands it takes it out.
 * - **Every obstacle on the round is drawn**, waiting off its kerb until it
 *   is set going, then crossing, then off the far kerb (`obstacles.ts`
 *   §`obstacleAcross`). A car pulling out is drawn driving out
 *   (`obstacles.ts` §`carPullingOut`): turned along its path, with the
 *   motion the realistic world poses its wheels, body and indicator from
 *   (`port.ts` §`DeliveryCarMotion`), which nothing handed the view before.
 * - **An oncoming rider steers round a rider lying on the road** (#3077,
 *   ADR 0094 D-3.3): while a crash draws the rider down
 *   ({@link DeliveryDrawInput.held}), one that reaches them is drawn passing
 *   them on the road's middle side (`obstacles.ts` §`drawnObstacleAcross`),
 *   never through them. A drawing only, as the stop itself is.
 *
 * And only what stands on the frame's corridor: a piece whose distance along
 * the route is outside the corridor's span is not drawn, rather than drawn
 * clamped to the corridor's end.
 *
 * ## The route's frame, onto the drawn road
 *
 * The throw and the obstacles live in the route's frame: a distance along it
 * (the odometer) and an offset across it, positive to the rider's right
 * (`racing-line.ts` §`ROAD_SIDE`). Each is placed on the frame's own corridor
 * as `scene.ts` §`markerAt` places a rider: interpolated between its points by
 * `along`, never `distance` (#253), and moved across the road along its
 * normal, `(−headingZ, headingX)`, at the road's height, which is flat across
 * its width. A marker is placed where #1808's pick found the house's front
 * step, which is already in local metres.
 *
 * ⚠️ **The corridor is read here, not through `scene.ts`**: importing
 * `scene.ts` would run every module it imports, and Delivery's code may reach
 * nothing it does not need (ADR 0059 D-2, `delivery-cannot-reach-trainer.test.ts`).
 * The interpolation is `scene.ts` §`placeOnCorridor`'s, restated, and the
 * test holds it to the corridor's own points and the road's normal.
 *
 * ## The parcel's height, which the throw does not model
 *
 * `throw.ts` flies a parcel in two numbers, along and across, and lands it at
 * the end of {@link PARCEL_FLIGHT_SECONDS}. Its height is a drawing: from
 * {@link PARCEL_HAND_METRES} above the road at the throw, in a lob
 * {@link PARCEL_LOB_METRES} above the straight line, down to the road at the
 * flight's end. It decides nothing.
 *
 * `GameView` hands {@link deliveryInView}'s result to the view on
 * `SceneFrame.delivery` on every frame of a ride that runs a round (#1816);
 * the browser gate's `delivery-harness.ts` hands it one too. The frame's
 * types are `port.ts`', so the view itself reaches none of Delivery's modules.
 *
 * ## Rain and dusk: a marker shows once the rider is closer (#2366, ADR 0065 D-10.4)
 *
 * On a level in rain or at dusk, a house's marker is drawn only once the
 * rider is within {@link LOW_LIGHT_REVEAL_METRES} of it
 * ({@link DeliveryDrawInput.revealMetres}); in clear daylight, and with the
 * assist's wider windows, as far as the corridor reaches, as before. A
 * drawing only: the house is on the round, said and thrown at exactly as in
 * clear weather. The frame also carries the round's weather
 * ({@link DeliveryInView.weather}) for the renderer's rain and light.
 *
 * ## A parcel's landing, marked (#2577)
 *
 * For `ride-round.ts` §`LANDING_SHOWN_SECONDS` after a parcel comes down, a
 * marker of its own stands where it did: a `'delivered'` mark on the house
 * that caught it, at the doorstep its marker stood on, and a `'missed'` mark
 * where a parcel no house caught came down, or on the house that must not get
 * a parcel that caught one. Told apart by shape, never by colour alone: a
 * ring for a hit, a cross for a miss (`three-renderer.ts` §`markerShape`). It
 * is drawn in rain and at dusk as in daylight: the rider has just thrown there.
 *
 * **Always where the chase camera sees it** (the owner's ruling of 2026-11-29
 * on #3260): a parcel carries the rider's speed, so it comes down level with
 * the rider, beside or behind the eye {@link CAMERA_BEHIND_RIDER_METRES} back,
 * and out of the frame. Given the rider's distance, a mark the camera would not
 * see is drawn instead at the nearest place it does: at least
 * {@link LANDED_MARK_AHEAD_METRES} ahead of the rider, and no further across
 * than {@link LANDED_MARK_SPREAD} of its depth in front of the eye, on its own
 * side of the road ({@link inChaseView}). It is placed on each frame, so for
 * the 1.5 s it is shown it keeps that place ahead of the rider.
 *
 * ## Nothing here leaves the ride
 *
 * Positions are held in memory for the frame (DL11), and nothing here formats
 * one into a string.
 */

import type {
  DeliveryInView,
  DeliveryMarkerPiece,
  DeliveryObstaclePiece,
  DeliveryPiece,
  DeliveryWeatherFrame,
} from '../port';
import type { CorridorPoint, RoadCorridor } from '../terrain';

import { CAMERA_BEHIND_RIDER_METRES } from './camera-clear';
import {
  carPullingOut,
  drawnObstacleAcross,
  obstacleAcross,
  obstacleAlong,
  type HeldRider,
  type Obstacle,
  type ObstacleState,
} from './obstacles';
import type { ParcelLanded } from './ride-round';
import type { Round } from './round';
import type { DeliveryTarget } from './targets';
import {
  DELIVERY_TICK_SECONDS,
  PARCEL_FLIGHT_SECONDS,
  PARCEL_THROW_SPEED_METRES_PER_SECOND,
  type ThrowState,
} from './throw';

/**
 * How high above the road a parcel leaves the rider's hand, in metres: about
 * a rider's shoulder on a bicycle. This project's own number, a drawing only.
 */
export const PARCEL_HAND_METRES = 1.1;

/**
 * How far above the straight line from the hand to the landing the parcel's
 * lob rises at its middle, in metres. This project's own number, a drawing only.
 */
export const PARCEL_LOB_METRES = 0.8;

/** How many whole turns a parcel makes about the vertical in its flight. A drawing only. */
export const PARCEL_SPIN_TURNS = 1;

/** Everything a frame of a Delivery round knows. */
export interface DeliveryDrawInput {
  /** The frame's corridor: what the pieces are placed on. Only its centreline is read. */
  readonly corridor: Pick<RoadCorridor, 'centre' | 'ridden'>;
  /** The round's houses, as #1808 picked them. */
  readonly targets: readonly DeliveryTarget[];
  /** The round as it stands: which houses still expect a parcel. */
  readonly round: Round;
  /** The parcels in flight, and the throw clock. */
  readonly throws: ThrowState;
  /** The round's obstacles, as #1811 placed them, and where each stands. */
  readonly obstacles: readonly Obstacle[];
  readonly obstacleState: ObstacleState;
  /**
   * The houses on a level that must not get a parcel (#2365): each wears its
   * own marker for the whole round, in rain or at dusk once the rider is
   * within the reveal distance as a house's is (#2366). None unless given.
   */
  readonly noDelivery?: readonly DeliveryTarget[];
  /**
   * #2366: the rider's distance after the last step that ran, metres, and how
   * near a house they must be for its marker to be drawn. Without a reveal
   * distance, every marker on the corridor is drawn.
   */
  readonly riderAlong?: number;
  readonly revealMetres?: number | undefined;
  /** #2366: the round's rain and dusk, handed on to the renderer. Clear daylight unless given. */
  readonly weather?: DeliveryWeatherFrame;
  /**
   * How far the frame is past the last simulation step, in ticks: `0` to `1`.
   * The pieces move between ticks with it, so a parcel does not step at 20 Hz
   * on a 60 Hz screen; what lands where is still the tick's (`throw.ts`).
   * Nought unless given.
   */
  readonly sinceStep?: number;
  /**
   * Whether a car's indicator is drawn lit steadily rather than flashing:
   * what `GameView` hands under `prefers-reduced-motion`
   * (`port.ts` §`DeliveryCarMotion.indicatorSeconds`). Flashing unless given.
   */
  readonly steadyIndicators?: boolean;
  /**
   * #3077, ADR 0094 D-3.3: the rider while a crash draws them down, where
   * they are drawn and the side they fell to, for an oncoming rider to steer
   * round (`obstacles.ts` §`drawnObstacleAcross`). Nobody is held unless given.
   */
  readonly held?: HeldRider | undefined;
  /** #2577: the parcels that came down lately, each marked where it did. None unless given. */
  readonly landed?: readonly ParcelLanded[];
}

/** A place on the corridor, and which way the road runs there. */
interface OnCorridor {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly headingX: number;
  readonly headingZ: number;
}

/**
 * Where `along` falls on the corridor, between its points, and the road's
 * heading there: `scene.ts` §`placeOnCorridor` and §`headingAt`. `undefined`
 * outside the corridor's span, or on a corridor with no length.
 */
function onCorridor(centre: readonly CorridorPoint[], along: number): OnCorridor | undefined {
  const last = centre.length - 1;
  if (last <= 0 || !Number.isFinite(along)) return undefined;
  const first = centre[0] as CorridorPoint;
  if (along < first.along || along > (centre[last] as CorridorPoint).along) return undefined;
  // The last point at or before `along`, never the last index.
  let low = 0;
  let high = last - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if ((centre[middle] as CorridorPoint).along > along) high = middle - 1;
    else low = middle;
  }
  const from = centre[low] as CorridorPoint;
  const to = centre[low + 1] as CorridorPoint;
  const span = to.along - from.along;
  const fraction = span > 0 ? Math.min(1, Math.max(0, (along - from.along) / span)) : 0;
  const dx = to.x - from.x;
  const dz = to.z - from.z;
  const length = Math.hypot(dx, dz);
  return {
    x: from.x + dx * fraction,
    y: from.y + (to.y - from.y) * fraction,
    z: from.z + dz * fraction,
    headingX: length > 0 ? dx / length : 0,
    headingZ: length > 0 ? dz / length : 1,
  };
}

/** `at` moved `across` metres to the rider's right, at `up` above the road, facing `turn` from the road's heading. */
function placed(at: OnCorridor, across: number, up: number, turn: number): DeliveryPiece {
  return {
    x: at.x - at.headingZ * across,
    y: at.y + up,
    z: at.z + at.headingX * across,
    yaw: Math.atan2(at.headingX, at.headingZ) + turn,
  };
}

/** The pieces a Delivery frame draws, as `port.ts` §`SceneFrame.delivery` carries them. @see the header */
export function deliveryInView(input: DeliveryDrawInput): DeliveryInView {
  // #4989: on the points the rider is laid on (`terrain.ts` §`riddenRoad`).
  const { centre } = input.corridor.ridden ?? input.corridor;
  const sinceStep = Math.min(1, Math.max(0, input.sinceStep ?? 0));

  const markers: DeliveryMarkerPiece[] = [];
  const { revealMetres, riderAlong } = input;
  for (const target of input.targets) {
    if (input.round.houses[target.position] !== 'expecting') continue;
    if (onCorridor(centre, target.distance) === undefined) continue;
    // #2366: in rain or at dusk, only once the rider is close enough to see it.
    if (!revealed(target.distance, riderAlong, revealMetres)) continue;
    // #2365: a mailbox wears its own marker, at the kerb where it stands.
    const kind = target.mailbox === true ? 'mailbox' : 'house';
    markers.push({ x: target.x, y: target.y, z: target.z, yaw: target.yaw, kind });
  }
  // #2365: a house that must not get a parcel wears its sign for the whole round.
  for (const house of input.noDelivery ?? []) {
    if (onCorridor(centre, house.distance) === undefined) continue;
    // #2366, the owner's ruling of 2026-11-12: in rain or at dusk its sign is
    // revealed as a house's marker is, only once the rider is that near it.
    if (!revealed(house.distance, riderAlong, revealMetres)) continue;
    markers.push({ x: house.x, y: house.y, z: house.z, yaw: house.yaw, kind: 'no-delivery' });
  }

  // #2577: where each parcel came down lately, a hit on its house and a miss where it fell.
  for (const landed of input.landed ?? []) {
    const mark = landedMark(landed, input.targets, input.noDelivery ?? [], centre, riderAlong);
    if (mark !== undefined) markers.push(mark);
  }

  const parcels: DeliveryPiece[] = [];
  const flight = PARCEL_FLIGHT_SECONDS;
  for (const parcel of input.throws.inFlight) {
    const seconds = Math.min(
      flight,
      (input.throws.tick - parcel.launchTick + sinceStep) * DELIVERY_TICK_SECONDS,
    );
    const at = onCorridor(centre, parcel.launchAlong + parcel.speed * seconds);
    if (at === undefined) continue;
    const share = seconds / flight;
    const across = PARCEL_THROW_SPEED_METRES_PER_SECOND * seconds;
    const up = PARCEL_HAND_METRES * (1 - share) + 4 * PARCEL_LOB_METRES * share * (1 - share);
    parcels.push(
      placed(
        at,
        parcel.side === 'right' ? across : -across,
        up,
        2 * Math.PI * PARCEL_SPIN_TURNS * share,
      ),
    );
  }

  const obstacles: DeliveryObstaclePiece[] = [];
  const { obstacleState } = input;
  input.obstacles.forEach((obstacle, index) => {
    const started = obstacleState.startedAt[index];
    const seconds =
      started === undefined
        ? 0
        : (obstacleState.tick - started + sinceStep) * DELIVERY_TICK_SECONDS;
    // #2364: another rider is drawn where they have ridden to.
    const at = onCorridor(centre, obstacleAlong(obstacle, seconds));
    if (at === undefined) return;
    // A car pulling out is drawn DRIVING out: turned along its path, its
    // wheels rolling and steered, its road-side indicator on.
    if (obstacle.kind === 'car-pulling-out' && obstacle.to !== undefined) {
      const car = carPullingOut(obstacle, seconds);
      obstacles.push({
        // A turn toward the rider's right is a yaw the other way. @see placed
        ...placed(at, car.across, 0, -car.heading),
        kind: obstacle.kind,
        index,
        car: {
          travelledMetres: car.travelled,
          speedMetresPerSecond: car.speed,
          // Its wheels are straight until it is set going.
          steerRadians: started === undefined ? 0 : car.steer,
          braking: car.braking,
          indicator: obstacle.from === 'left' ? 'right' : 'left',
          // It flashes from when the car is set going; lit steadily until
          // then, and throughout under reduced motion.
          ...(started === undefined || input.steadyIndicators === true
            ? {}
            : { indicatorSeconds: seconds }),
        },
      });
      return;
    }
    // #3077: an oncoming rider steers round a rider lying on the road. Every
    // other kind, a dog among them, is where `obstacleAcross` puts it.
    const across = drawnObstacleAcross(obstacle, seconds, input.held);
    obstacles.push({
      ...placed(at, across, 0, obstacleTurn(obstacle)),
      kind: obstacle.kind,
      index,
      // #3288: a dog trots through how far it has run, and stands when it stops.
      ...(obstacle.kind === 'dog'
        ? { ranMetres: Math.abs(across - obstacleAcross(obstacle, 0)) }
        : {}),
    });
  });

  return input.weather === undefined
    ? { parcels, markers, obstacles }
    : { parcels, markers, obstacles, weather: input.weather };
}

/**
 * How far ahead of the rider a landing's mark stands at the least, metres:
 * **10**, so 14.5 m in front of the chase camera's eye, clear of the rider's
 * own figure and of the bottom of the frame. This project's own number, for the
 * owner's ruling of 2026-11-29 on #3260. @see the header
 */
export const LANDED_MARK_AHEAD_METRES = 10;

/**
 * How far across a landing's mark may stand, per metre of depth in front of
 * the eye, measured from the road's centre: **0.35**. The narrowest frame the
 * camera draws, a phone upright, sees 0.46 to each side of its axis
 * (`camera.ts` §`horizontalSpread`), and the eye follows the rider across the
 * road, so this leaves room for the rider's own lane. @see the header
 */
export const LANDED_MARK_SPREAD = 0.35;

/** Half the widest mark, the miss's cross, metres (`three-renderer.ts`): kept inside the view whole. */
const LANDED_MARK_HALF_WIDTH_METRES = 0.7;

/**
 * Where a mark at `along`, `across` metres right of the centre, is drawn for a
 * rider at `riderAlong` (#3260): where it is when the chase camera sees it,
 * otherwise moved ahead to {@link LANDED_MARK_AHEAD_METRES} past the rider and
 * in to {@link LANDED_MARK_SPREAD} of its depth, on its own side.
 */
function inChaseView(
  along: number,
  across: number,
  riderAlong: number,
): { readonly along: number; readonly across: number } {
  const ahead = Math.max(along, riderAlong + LANDED_MARK_AHEAD_METRES);
  const depth = ahead - (riderAlong - CAMERA_BEHIND_RIDER_METRES);
  const limit = Math.max(0, depth * LANDED_MARK_SPREAD - LANDED_MARK_HALF_WIDTH_METRES);
  return { along: ahead, across: Math.min(limit, Math.max(-limit, across)) };
}

/**
 * The mark a landing leaves (#2577): on the house that caught it, where its
 * marker stood, or, for a parcel no house caught, on the ground where it came
 * down; moved to where the chase camera sees it when that is not in view and
 * the rider's distance is given ({@link inChaseView}, #3260). `undefined` off
 * the frame's corridor.
 */
function landedMark(
  landed: ParcelLanded,
  targets: readonly DeliveryTarget[],
  noDelivery: readonly DeliveryTarget[],
  centre: readonly CorridorPoint[],
  riderAlong: number | undefined,
): DeliveryMarkerPiece | undefined {
  const kind = landed.kind === 'delivered' ? 'delivered' : 'missed';
  const house =
    landed.house === undefined
      ? undefined
      : landed.kind === 'delivered'
        ? targets.find((target) => target.position === landed.house)
        : noDelivery[landed.house];
  let natural: DeliveryMarkerPiece;
  let along: number;
  let across: number;
  if (house !== undefined) {
    const at = onCorridor(centre, house.distance);
    if (at === undefined) return undefined;
    natural = { x: house.x, y: house.y, z: house.z, yaw: house.yaw, kind };
    along = house.distance;
    // The doorstep's offset to the right of the road there: `placed`'s right, read back.
    across = -(house.x - at.x) * at.headingZ + (house.z - at.z) * at.headingX;
  } else {
    const at = onCorridor(centre, landed.along);
    if (at === undefined) return undefined;
    along = landed.along;
    across = landed.side === 'right' ? landed.across : -landed.across;
    natural = { ...placed(at, across, 0, 0), kind };
  }
  if (riderAlong === undefined || !Number.isFinite(riderAlong)) return natural;
  const seen = inChaseView(along, across, riderAlong);
  if (seen.along === along && seen.across === across) return natural;
  const at = onCorridor(centre, seen.along);
  if (at === undefined) return natural;
  return { ...placed(at, seen.across, 0, 0), kind };
}

/**
 * How near a house the rider must be for its marker to be drawn in rain or at
 * dusk, metres — #2366: **40**. At `obstacles.ts`
 * §`AVOIDABLE_FASTEST_METRES_PER_SECOND` (12 m/s) that is 3.4 s before the
 * house's throw window closes (`throw.ts` §`THROW_WINDOW_AFTER_METRES`), and
 * the window opens 20 m after the marker shows; a level's own narrower window
 * (#2931) closes up to a metre sooner and opens later, so at least 3.3 s
 * (`weather.test.ts` sweeps each shipped level's own). This project's own number,
 * for the owner's approval in #2366's pull request.
 */
export const LOW_LIGHT_REVEAL_METRES = 40;

/** Whether a house at `distance` is near enough the rider to be drawn, with no reveal distance always. */
function revealed(
  distance: number,
  riderAlong: number | undefined,
  revealMetres: number | undefined,
): boolean {
  if (revealMetres === undefined || riderAlong === undefined) return true;
  return distance - riderAlong <= revealMetres;
}

/**
 * How an obstacle faces, from the road's heading — #2364: another rider faces
 * the rider, coming the other way, and a dog faces where it runs: its drawn
 * head is to its left (`three-renderer.ts` §`dogParts`), so a dog from the
 * left kerb is turned about. Every other kind faces along the road.
 */
function obstacleTurn(obstacle: Obstacle): number {
  if (obstacle.kind === 'oncoming-rider') return Math.PI;
  if (obstacle.kind === 'dog' && obstacle.from === 'left') return Math.PI;
  return 0;
}
