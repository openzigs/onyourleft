// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Which of Delivery's game sounds one frame's steps call for — #3012. The
 * owner on the tablet, 2026-11-21: *"I don't hear any sounds effects in the
 * game at all."*
 *
 * Pure: it reads the round before and after the frame's steps
 * (`ride-round.ts` §`stepDeliveryRide`) and names the sounds, in the order
 * they happened within the frame as near as one frame can tell. `GameView`
 * plays each through `game-effects.ts` on the **effects** bus. Nothing here
 * plays anything, and nothing here reaches the simulation, the grade or the
 * trainer (ADR 0059 D-2.1, `delivery-cannot-reach-trainer.test.ts`).
 *
 * ## Nothing carried by sound alone
 *
 * Every sound here has its equivalent on the screen or in words already
 * (the Game Accessibility Guidelines, epic #2033): a throw draws the parcel;
 * a delivery and a miss move the HUD's *Houses* and are said; a crash shows
 * *Crashed* and is said; each moving hazard is said as it is set going
 * (`hud/delivery-announce.ts` §`oweObstacleAhead`) and drawn; and a car
 * pulling out is drawn driving out with its indicator on.
 *
 * - `delivery-throw`: a throw was taken.
 * - `delivery-delivered` / `delivery-missed`: a house went from expecting to
 *   delivered or to missed, once a frame whatever the count.
 * - `delivery-missed` too (#4054, the owner's ruling of 2026-12-10): a parcel
 *   came down where no house caught it, or on a house that gets none
 *   (`ParcelLanded`'s `missed` and `no-delivery`), on its landing frame,
 *   while the round runs. Once it has ended (`DeliveryRide.outcome` set when
 *   the frame began) a parcel stays silent wherever it comes down, a served
 *   house too, as before #4054: the throw then calls every landing wasted or
 *   no-delivery (the owner's ruling of 2026-12-10 on #4196).
 *   At most one landing sound a frame: a frame a parcel also landed on a house
 *   plays the hit alone, and the miss is still drawn and said
 *   (`hud/delivery-announce.ts` §`oweLanded`). A frame on which a house is
 *   also passed unserved plays the miss once, never twice.
 * - `delivery-crash`: a crash was counted.
 * - `hazard-dog`, `hazard-car`, `hazard-rider`: a moving hazard was set going
 *   (#2364), the moment it is said. `hazard-car` is the car pulling out's and
 *   the slow car's (#4556, ADR 0114 D-10.5).
 * - `car-engine` (#2992): a car pulling out started to drive out, its own
 *   `startAfter` after it was set going. Never a slow car's.
 */

import type { GameEffectName } from '../audio-port';

import type { Obstacle, ObstacleKind } from './obstacles';
import type { DeliveryRide, DeliveryRideStepped } from './ride-round';
import { DELIVERY_TICK_SECONDS } from './throw';

/** The warning each moving hazard sounds as it is set going. */
const HAZARD_SOUND: Partial<Readonly<Record<ObstacleKind, GameEffectName>>> = {
  dog: 'hazard-dog',
  'car-pulling-out': 'hazard-car',
  'oncoming-rider': 'hazard-rider',
  'slow-car': 'hazard-car',
};

/** Seconds since `obstacle` was set going at `tick`, or `undefined` while it waits. */
function secondsGoing(startedAt: number | undefined, tick: number): number | undefined {
  return startedAt === undefined ? undefined : (tick - startedAt) * DELIVERY_TICK_SECONDS;
}

/** Whether a car pulling out started to drive out between the two ticks. */
function droveOut(
  obstacle: Obstacle,
  before: number | undefined,
  after: number | undefined,
): boolean {
  if (obstacle.kind !== 'car-pulling-out' || obstacle.startAfter === undefined) return false;
  if (after === undefined || after < obstacle.startAfter) return false;
  return before === undefined || before < obstacle.startAfter;
}

/** The sounds `stepped` calls for, the round having stood at `before` when the frame began. */
export function deliverySounds(
  before: DeliveryRide,
  stepped: DeliveryRideStepped,
): readonly GameEffectName[] {
  const after = stepped.ride;
  const sounds: GameEffectName[] = [];
  if (stepped.thrown) sounds.push('delivery-throw');
  // Its warning as it is set going, and its engine as it drives out.
  after.obstacles.forEach((obstacle, index) => {
    const was = before.obstacleState.startedAt[index];
    const now = after.obstacleState.startedAt[index];
    const warning = HAZARD_SOUND[obstacle.kind];
    if (warning !== undefined && was === undefined && now !== undefined) sounds.push(warning);
    if (
      droveOut(
        obstacle,
        secondsGoing(was, before.obstacleState.tick),
        secondsGoing(now, after.obstacleState.tick),
      )
    ) {
      sounds.push('car-engine');
    }
  });
  let delivered = false;
  let missed = false;
  after.round.houses.forEach((outcome, position) => {
    if (before.round.houses[position] !== 'expecting') return;
    if (outcome === 'delivered') delivered = true;
    else if (outcome === 'missed') missed = true;
  });
  // #4054: a parcel no house to deliver to caught, heard unless a hit was;
  // silent once the round is over, where every landing is wasted (owner, 2026-12-10).
  const roundRunning = before.outcome === undefined;
  const landedWide = roundRunning && stepped.landed.some((landed) => landed.kind !== 'delivered');
  if (delivered) sounds.push('delivery-delivered');
  if (missed || (landedWide && !delivered)) sounds.push('delivery-missed');
  if (stepped.crashes > 0) sounds.push('delivery-crash');
  return sounds;
}
