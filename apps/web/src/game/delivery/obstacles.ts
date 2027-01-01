// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Delivery's obstacles and the crash penalty, as pure logic on the game's own
 * tick — #1811, resting on the owner's rulings DL1 and DL5 of 2026-10-27
 * (epic #1803), recorded as ADR 0059 D-1 and D-2.
 *
 * A game ride places the round's obstacles at its start and steps them once
 * for each simulation step, through `ride-round.ts` (#1816).
 *
 * ⚠️ **The obstacles are stepped only on a simulation step that actually
 * ran** — never while the ride is paused or stopped (`ride-round.ts` §"The
 * steps that ran"). A rolling obstacle still crosses a rider whose speed is
 * nought, so stepping on a tick the rider did not ride would cost a point for
 * not moving.
 *
 * ## A crash costs points and stops the DRAWN rider, never the ride (ADR 0094)
 *
 * A {@link Crash} is a score delta and nothing more here. Since ADR 0094
 * (#3021, superseding ADR 0059 D-2.4 for Delivery rounds) a crash also stops
 * the drawn rider, who gets back on and catches up, but that is
 * `ride-round.ts`' second distance (§"A crash stops the DRAWN rider"), never
 * the simulation's: the grade the trainer gets is read at the rider's
 * simulated distance, so a slow-down of THAT would change when every later
 * grade is written, which is a game event changing what the trainer is sent
 * (ADR 0059 D-2.1, unchanged). The rider is met here where they are drawn.
 * Nothing here imports the simulation, the gradient driver or a trainer port,
 * and `delivery-cannot-reach-trainer.test.ts` (#1807) holds that.
 *
 * ## Dodged by timing, because phase 0 has no steering
 *
 * The rider's lateral offset is a drawing (`scene.ts` §`lateralOf`), and in
 * phase 0 nothing the rider does moves it (lane steering is #1820). So an
 * obstacle that stood still in the road would be unavoidable, and none does:
 * every obstacle **crosses the carriageway**, from just off one kerb to just
 * off the other, and is a hazard only while it is in the rider's drawn line.
 * The rider avoids it by arriving earlier or later — by power.
 *
 * ## Standing in a lane, when the rider can steer (#1820)
 *
 * With lane steering (`steer.ts`), a static obstacle becomes allowed, provided
 * another lane is clear. {@link placeObstacles} asked for a round the rider
 * can steer makes {@link STANDING_OBSTACLE_SHARE} of its obstacles
 * {@link StandingObstacle}s, each standing still in one seeded lane of
 * `steer.ts` §`LANE_OFFSETS_METRES`; the rest cross as above. A placement
 * holds one obstacle in each stretch of road, so no distance has more than one
 * lane blocked, and the test sweeps that. A round the rider cannot steer — a
 * room ride (DL9), or any ride that does not ask — places none, exactly as
 * before.
 *
 * An obstacle is **set going** when the rider comes within
 * {@link OBSTACLE_SIGHT_METRES} of it, waits there off the kerb for its
 * `startAfter` seconds, then crosses at its kind's speed. Placement chooses
 * `startAfter` so that a rider holding the obstacle's seeded on-time speed,
 * from {@link ON_TIME_SLOWEST_METRES_PER_SECOND} to
 * {@link ON_TIME_FASTEST_METRES_PER_SECOND}, reaches it as its middle crosses
 * the road's centre line. Faster arrives first; slower arrives after it has
 * gone. Every placed obstacle is avoidable at some speed from
 * {@link AVOIDABLE_SLOWEST_METRES_PER_SECOND} to
 * {@link AVOIDABLE_FASTEST_METRES_PER_SECOND} at every drawn line, and the
 * test sweeps that.
 *
 * ## The round's score, and only the round's (owner's ruling of 2026-10-28)
 *
 * {@link scoreAfter} keeps the day's round score **never below nought at any
 * moment**: a crash at nought costs nothing, so two crashes and then three
 * deliveries score 3. A crash comes off the round's score only. The week's
 * score is `round.ts` §`endRound`'s, deliveries only, and nothing here
 * reaches it: this module imports nothing from `round.ts` or
 * `delivery-progress.ts`.
 *
 * ## Our own roster (DL1)
 *
 * A wheelie bin, a hand trolley and a traffic cone, each rolling loose across
 * the road. **On a rider's own route** no animal and no person is an
 * obstacle: people are `people.ts`' and are never on the carriageway (#1811's
 * roster, approved by the owner on 2026-10-28). Nothing here is taken from
 * another game.
 *
 * **On a built-in level** (#2364, ADR 0065 D-10.2, superseding #1811's
 * roster for level rounds only, on the owner's ruling of 2026-11-08) a dog,
 * a car pulling out and another rider coming the other way are hazards too:
 * the moving hazards of the section below. They stay hazards only (D-10.6):
 * a contact costs the rider {@link CRASH_SCORE_DELTA} and nothing else, the
 * dog or the rider carries on as before, unhurt and unmoved, and nothing
 * scores for touching either. "Other riders" are drawn figures of the level,
 * never the pacer, a bot or another rider's data (D-10.7).
 *
 * ## A level's moving hazards, with fair warning (#2364, ADR 0065 D-10.2, D-10.9)
 *
 * A level whose `round.hazardsPerKilometre.moving` is above nought makes that
 * share of its slots a moving hazard ({@link levelObstacleMix}'s
 * `movingShare`). Each comes onto the carriageway **from off it**, from the
 * kerb on its seeded side, and never appears in a lane. It stands at least
 * {@link MOVING_HAZARD_SIGHT_METRES} into its own stretch, where no other
 * obstacle is, so it never enters a lane a standing obstacle blocks at that
 * distance, and it is set going — and said in words, `hud/delivery-announce.ts`
 * — when the rider comes within that distance, at least
 * {@link MOVING_HAZARD_WARNING_SECONDS} before it can touch them. A dog crosses
 * the whole road and is dodged by timing, as a bin is; a car pulling out drives
 * out ({@link carPullingOut}) and stops in its kerb lane ({@link LaneObstacle}), and another rider rides out into
 * theirs and then toward the rider ({@link obstacleAlong}), each dodged by
 * changing lane. `moving-hazards.test.ts` sweeps every one at every avoidable speed
 * and lane.
 *
 * ## The slow car ahead (#4556, ADR 0114 D-10)
 *
 * The fourth moving hazard, on a level only: a car that waits off the
 * right-hand kerb, comes out as the rider comes within
 * {@link MOVING_HAZARD_SIGHT_METRES} and drives on ahead in the rider's own
 * lane, slower than they ride, to be steered round. **It moves with the
 * rider's drawn distance and with nothing else** ({@link slowCarAt}): a rider
 * who stops holds it where it is, as a crash does, so nobody is run down by
 * it and waiting behind it costs nothing. Only touching it scores. Its whole
 * way, from where it waits to where the rider has passed it, is inside its
 * own stretch ({@link SLOW_CAR_STRETCH_METRES}), where no other obstacle is.
 *
 * ## A level's obstacles: parked cars and bins, standing (#2362, ADR 0065 D-10.1)
 *
 * A built-in level's round adds a **parked car**, which stands at the kerb
 * side of the road — in one of the two kerb lanes of `steer.ts`
 * §`LANE_OFFSETS_METRES`, never the middle one, its outer side
 * {@link PARKED_CAR_KERB_GAP_METRES} off the kerb rather than on the lane's
 * middle ({@link parkedCarStands}) — and never crosses. It still blocks its
 * lane: a rider on that lane's middle meets it. A level
 * hands {@link placeObstacles} its {@link ObstacleMix}: how many obstacles a
 * kilometre, from its `round.hazardsPerKilometre.static`, and what share of
 * them stand. Its standing obstacles are drawn from
 * {@link LEVEL_STANDING_KINDS}, a parked car or a bin, three in four of them
 * cars since #2969 ({@link LEVEL_PARKED_CAR_SHARE}). Since the owner's
 * ruling of 2026-11-08 a level round's count is held to a range
 * ({@link levelObstacleMix}; since #2969 level 1 is 2 to 11), and its span is cut into
 * that many equal stretches, none shorter than
 * {@link LEVEL_SHORTEST_STRETCH_METRES}. The one-in-each-stretch rule is
 * unchanged, so no distance has more than one lane blocked, a car's whole length
 * counted: an obstacle stands at least {@link OBSTACLE_SIGHT_METRES} into its
 * stretch, far more than any obstacle's half length. A ride with no mix — a
 * rider's own route — places exactly what it placed before.
 *
 * A crash into a parked car is drawn as one, not as a ride through it: from
 * the tick the rider touches it, {@link clearOfParkedCars} moves the rider's
 * drawn place to the car's road side for as long as the rider is beside it,
 * and leaves the lane they steer to as they chose it. It is a sideways move
 * of the drawing only and never a slow-down (ADR 0065 D-11): the rider's
 * distance, speed and the trainer's grade are the simulation's, and no other
 * obstacle meets the moved place (`ride-round.ts`), so it scores nothing.
 *
 * ## The route's own frame, and the tick
 *
 * Positions are a distance along the route (the odometer, as the rider's) and
 * an offset across it from the centre line, **positive to the rider's right**
 * (`racing-line.ts` §`ROAD_SIDE`). {@link stepObstacles} runs one tick of
 * `throw.ts` §`DELIVERY_TICK_SECONDS`, the simulation's own step, and sweeps
 * the rider back over the road it covered on that tick at its speed, so no
 * speed carries it through an obstacle between two ticks. An obstacle moves
 * at most a quarter of a metre a tick (an oncoming rider along the road; a dog 0.15 m), far less than its own length and the
 * rider's, so its own position is taken at the tick's end.
 *
 * ⚠️ **The bicycle's size is written here, not imported**, and the test pins
 * it to `bicycle.ts`: that module imports `@onyourleft/store` and the design
 * tokens, and this one may reach nothing it does not need (ADR 0059 D-2).
 *
 * ## The numbers are this project's own, approved by the owner on 2026-10-28
 *
 * {@link OBSTACLE_SIGHT_METRES}, {@link OBSTACLE_SPACING_METRES}, the on-time
 * and avoidable speed ranges, {@link OBSTACLE_KINDS} and
 * {@link CRASH_SCORE_DELTA}, as proposed in #1811's pull request; nothing
 * else here hard-codes them.
 *
 * ## Fewer or none, the assist setting (#1813, DL10)
 *
 * {@link placeObstacles} takes the assist's `ObstacleSetting`: `'normal'`,
 * `'fewer'`, which keeps one in {@link FEWER_OBSTACLES_KEEP_ONE_IN} of the
 * obstacles `'normal'` places, each where it would have been, and `'none'`.
 * DL10 asked for **slower** obstacles as the middle choice, and in phase 0
 * that would be harder, not easier: an obstacle is dodged by timing, and one
 * that crosses more slowly is in the rider's line for longer, so more arrival
 * speeds meet it. Fewer is what lowers the pressure while the rider cannot
 * steer. The setting itself is `assist-preference.ts`'.
 *
 * ## Nothing here leaves the ride
 *
 * Obstacles are placed from the round's in-memory seed (#1808, ADR 0059 D-4)
 * and held in memory for the ride. No error message here formats a position,
 * a distance, a speed or a seed (CLAUDE.md §6, ADR 0004 D): each names the
 * field and the constraint.
 */

import { fmix32, mixInto, uniformFrom } from '../seeded';

import type { ObstacleSetting } from './assist-preference';
import { CRASH_LEAN_RADIANS } from './crash-look';
import type { LevelRound } from './levels/level-file';
import { LANE_OFFSETS_METRES } from './steer';
import { CARRIAGEWAY_HALF_WIDTH_METRES, DELIVERY_TICK_SECONDS } from './throw';

/** How far ahead of the rider an obstacle is set going, in metres. */
export const OBSTACLE_SIGHT_METRES = 60;

/**
 * The stretch of road each obstacle is placed in, in metres. Two obstacles
 * are never closer than {@link OBSTACLE_SIGHT_METRES}, so the next is set
 * going no sooner than the rider reaches the last.
 */
export const OBSTACLE_SPACING_METRES = 250;

/** The slowest seeded on-time speed: 6 m/s, 21.6 km/h. */
export const ON_TIME_SLOWEST_METRES_PER_SECOND = 6;

/** The fastest seeded on-time speed: 9 m/s, 32.4 km/h. */
export const ON_TIME_FASTEST_METRES_PER_SECOND = 9;

/**
 * The slow end of the speeds every obstacle must be avoidable within: 3 m/s, 10.8 km/h.
 *
 * @test-facing the bound `obstacles.test.ts` sweeps every placed obstacle's
 * avoidability over; placement is built to meet it and does not read it
 */
export const AVOIDABLE_SLOWEST_METRES_PER_SECOND = 3;

/**
 * The fast end of the speeds every obstacle must be avoidable within: 12 m/s, 43.2 km/h.
 * The other bound of `obstacles.test.ts`' sweep, as above; since #3021 it also
 * caps the speed a crash's payout draws the rider at (`ride-round.ts`
 * §`payoutSpeed`, ADR 0094 D-4.3), so the payout never draws them faster than
 * every hazard is proved avoidable at.
 */
export const AVOIDABLE_FASTEST_METRES_PER_SECOND = 12;

/** What one crash does to the round's score: one point off, as one delivery is one point on. */
export const CRASH_SCORE_DELTA = -1;

/** How far the bicycle reaches ahead of its origin, in metres: `bicycle.ts` §`BICYCLE_FRONT_METRES`, pinned by the test. */
export const RIDER_AHEAD_METRES = 0.86;

/** How far the bicycle reaches behind its origin, in metres: `bicycle.ts`' length less its front, pinned by the test. */
export const RIDER_BEHIND_METRES = 0.84;

/** Half the rider's width across the road, in metres: `bicycle.ts` §`RIDER_HALF_WIDTH_METRES`, pinned by the test. */
export const RIDER_HALF_WIDTH_METRES = 0.2;

/** What an obstacle is. */
export type ObstacleKind =
  | 'bin'
  | 'trolley'
  | 'cone'
  | 'parked-car'
  | 'dog'
  | 'car-pulling-out'
  | 'oncoming-rider'
  | 'slow-car';

export interface ObstacleShape {
  /** Half its size along the road, in metres. */
  readonly halfLength: number;
  /** Half its size across the road, in metres. */
  readonly halfWidth: number;
  /** How fast it crosses the road, in metres a second; `0` for one that never crosses. */
  readonly speed: number;
}

/**
 * The roster. A parked car (#2362) is 4.4 m long and 1.8 m wide, and never
 * crosses: it only ever stands, so its speed is nought and nothing divides by it.
 *
 * The moving hazards (#2364, {@link MOVING_HAZARD_KINDS}): a dog runs across
 * the road side on, so it is 0.9 m across and 0.4 m along it, at 3 m/s; a car
 * pulling out is a parked car's size and DRIVES out ({@link carPullingOut}),
 * so its `speed` here is read by nothing; another rider is
 * a bicycle's size, 1.7 m along and 0.6 m across, riding out from the kerb at
 * 1.5 m/s and then toward the rider at {@link ONCOMING_RIDER_METRES_PER_SECOND};
 * and the slow car ahead (#4556) is a parked car's size and moves with the
 * rider's drawn distance ({@link slowCarAt}), so its `speed` is nought.
 * This project's own numbers, for the owner's approval in #2364's pull request.
 */
export const OBSTACLE_KINDS: Readonly<Record<ObstacleKind, ObstacleShape>> = Object.freeze({
  bin: Object.freeze({ halfLength: 0.37, halfWidth: 0.3, speed: 1 }),
  trolley: Object.freeze({ halfLength: 0.25, halfWidth: 0.3, speed: 1.5 }),
  cone: Object.freeze({ halfLength: 0.2, halfWidth: 0.2, speed: 2 }),
  'parked-car': Object.freeze({ halfLength: 2.2, halfWidth: 0.9, speed: 0 }),
  dog: Object.freeze({ halfLength: 0.2, halfWidth: 0.45, speed: 3 }),
  'car-pulling-out': Object.freeze({ halfLength: 2.2, halfWidth: 0.9, speed: 1.5 }),
  'oncoming-rider': Object.freeze({ halfLength: 0.85, halfWidth: 0.3, speed: 1.5 }),
  'slow-car': Object.freeze({ halfLength: 2.2, halfWidth: 0.9, speed: 0 }),
});

/**
 * The moving hazards a level places (#2364, ADR 0065 D-10.2), in the order
 * placement draws from: a dog that runs out across the road, a car pulling
 * out of a driveway into its kerb lane, another rider who rides out from
 * the kerb and comes the other way in its kerb lane, and since #4556 (ADR 0114
 * D-10) a slow car ahead, driving the rider's way in the rider's own lane, in
 * a stretch long enough to hold it ({@link SLOW_CAR_STRETCH_METRES}). Each has
 * an equal share (the owner's ruling of 2026-12-17). Each comes onto the
 * carriageway from off it, never appears in a lane, and is set going and said
 * {@link MOVING_HAZARD_SIGHT_METRES} ahead.
 */
export const MOVING_HAZARD_KINDS: readonly ObstacleKind[] = Object.freeze([
  'dog',
  'car-pulling-out',
  'oncoming-rider',
  'slow-car',
]);

/**
 * How far ahead of the rider a moving hazard is set going, and said, in
 * metres — #2364: **90**, half as far again as a standing obstacle's
 * {@link OBSTACLE_SIGHT_METRES}, because a rider coming the other way closes
 * on the rider at both their speeds. At the fastest avoidable speed the
 * warning comes at least {@link MOVING_HAZARD_WARNING_SECONDS} before any
 * contact, and `moving-hazards.test.ts` sweeps that. This project's own number.
 */
export const MOVING_HAZARD_SIGHT_METRES = 90;

/**
 * The least time between a moving hazard being said and the earliest tick it
 * can touch a rider, at any speed from {@link AVOIDABLE_SLOWEST_METRES_PER_SECOND}
 * to {@link AVOIDABLE_FASTEST_METRES_PER_SECOND} and in any lane: **4 s**, ten
 * lane changes (`lanes.ts` §`LANE_CHANGE_SECONDS`). This project's own number.
 *
 * @test-facing the bound `moving-hazards.test.ts` sweeps every placed moving
 * hazard's warning against; placement is built to meet it and does not read it
 */
export const MOVING_HAZARD_WARNING_SECONDS = 4;

/** How fast another rider comes the other way once in their lane, metres a second: 5, 18 km/h. */
export const ONCOMING_RIDER_METRES_PER_SECOND = 5;

/**
 * How far ahead an obstacle is set going: {@link MOVING_HAZARD_SIGHT_METRES}
 * for a moving hazard, else {@link OBSTACLE_SIGHT_METRES}.
 */
export function obstacleSightMetres(obstacle: Pick<Obstacle, 'kind'>): number {
  return MOVING_HAZARD_KINDS.includes(obstacle.kind)
    ? MOVING_HAZARD_SIGHT_METRES
    : OBSTACLE_SIGHT_METRES;
}

/**
 * The kinds that cross the road, in the order placement draws from. Written
 * out, not read off {@link OBSTACLE_KINDS}, so a kind added there does not
 * move a single obstacle on a rider's own route.
 */
export const CROSSING_OBSTACLE_KINDS: readonly ObstacleKind[] = Object.freeze([
  'bin',
  'trolley',
  'cone',
]);

/**
 * How far a parked car's outer side stands off the kerb, in metres — #2362:
 * **0.2**, less than the bicycle's width, so no rider squeezes past it on the
 * kerb side. This project's own number.
 */
export const PARKED_CAR_KERB_GAP_METRES = 0.2;

/**
 * How far a rider moved clear of a parked car is drawn from its side, in
 * metres — **0.75**, #2396. It was a hand's breadth (0.05) in #2362, and the
 * owner's comment of 2026-11-09 on #2396 found an unsteered ride drawn passing
 * every right-hand car that close. Three-quarters of a metre is about a car
 * door's swing, the room a rider leaves a parked car; it puts the rider's
 * middle 0.55 m right of the centre line, still on the road's right half.
 * This project's own number, for the owner's screenshots.
 */
export const PARKED_CAR_CLEARANCE_METRES = 0.75;

/**
 * Where a parked car stands across the road, in metres right of the centre
 * line, at the kerb on `side`: its outer side {@link PARKED_CAR_KERB_GAP_METRES}
 * inside the carriageway's edge, so in the kerb lane but not on its middle.
 */
export function parkedCarStands(side: 'left' | 'right'): number {
  const offset =
    CARRIAGEWAY_HALF_WIDTH_METRES -
    OBSTACLE_KINDS['parked-car'].halfWidth -
    PARKED_CAR_KERB_GAP_METRES;
  return side === 'left' ? -offset : offset;
}

/** The kinds a level's round stands in a lane (#2362, ADR 0065 D-10.1), in the order placement draws from. */
export const LEVEL_STANDING_KINDS: readonly ObstacleKind[] = Object.freeze(['parked-car', 'bin']);

/**
 * The share of a level round's standing obstacles that are parked cars, the
 * rest bins — #2969, the owner's tablet ride of 2026-11-20 (*"not seeing
 * cars"*): **three in four**, rounded up, so a round with any standing
 * obstacle has at least one car. It was a seeded coin before, so a round could
 * stand nothing but bins. Which of them are cars is seeded. This project's own
 * number, for the owner's approval in #2969's pull request.
 */
export const LEVEL_PARKED_CAR_SHARE = 0.75;

/**
 * One obstacle on the round, in memory for the ride only: one that crosses
 * the road, one that stands in a lane, one that comes out into a lane and
 * stays in it (#2364), or a slow car ahead (#4556).
 */
export type Obstacle = CrossingObstacle | StandingObstacle | LaneObstacle | SlowCarObstacle;

/** An obstacle that crosses the carriageway, and is dodged by timing. */
export interface CrossingObstacle {
  readonly kind: ObstacleKind;
  /** Its distance along the route, in metres: the odometer, as the rider's. */
  readonly along: number;
  /** The kerb it comes from, facing the way the rider rides. */
  readonly from: 'left' | 'right';
  /** Seconds it waits off the kerb after it is set going, before it crosses. */
  readonly startAfter: number;
  /** It does not stand still. @see StandingObstacle.stands */
  readonly stands?: undefined;
  /** It crosses the whole road. @see LaneObstacle.to */
  readonly to?: undefined;
  /** It never rides along the road. @see LaneObstacle.rides */
  readonly rides?: undefined;
  /** It does not drive with the rider. @see SlowCarObstacle.pace */
  readonly pace?: undefined;
}

/**
 * A moving hazard that comes out from off one kerb into the lane on that
 * side and stays in it — #2364: a car pulling out, which stops there, or
 * another rider, who then rides toward the rider. Dodged by changing lane, or
 * by passing before it is out. It never crosses into another lane.
 */
export interface LaneObstacle {
  readonly kind: ObstacleKind;
  /** Where it comes onto the carriageway, along the route, in metres. */
  readonly along: number;
  /** The kerb it comes out from, facing the way the rider rides. */
  readonly from: 'left' | 'right';
  /** Seconds it waits off the kerb after it is set going, before it comes out. */
  readonly startAfter: number;
  /** Where it comes to across the road, metres right of the centre line: in the lane on its kerb's side. */
  readonly to: number;
  /** Once there, how fast it moves along the road, metres a second: negative toward the rider, nought to stay. */
  readonly rides: number;
  /** It stands in no lane from the start. */
  readonly stands?: undefined;
  /** It does not drive with the rider. @see SlowCarObstacle.pace */
  readonly pace?: undefined;
}

/**
 * A slow car ahead — #4556, ADR 0114 D-10: it waits off the right-hand kerb,
 * comes out into the rider's own lane as the rider comes within
 * {@link MOVING_HAZARD_SIGHT_METRES}, and drives on ahead at a share of the
 * rider's pace, to be steered round. ⚠️ **No tick, frame count or clock moves
 * it**: where it is is {@link slowCarAt}'s, a function of the rider's DRAWN
 * distance and of these numbers, so a rider who stops, and a crash, hold it.
 */
export interface SlowCarObstacle {
  readonly kind: 'slow-car';
  /** Where it waits off the kerb, along the route, in metres: ADR 0114's `w`. */
  readonly along: number;
  /** Its kerb: the rider's own side, always. */
  readonly from: 'right';
  /** The lane it holds once out, metres right of the centre line: {@link SLOW_CAR_LANE_METRES}. */
  readonly to: number;
  /** How far it drives for each metre the rider is drawn to ride: ADR 0114's `k`, {@link SLOW_CAR_PACE}. */
  readonly pace: number;
  /** It stands in no lane from the start. */
  readonly stands?: undefined;
  /** It waits for no time: it is set going and driving at once. */
  readonly startAfter?: undefined;
  /** It has no speed of its own. */
  readonly rides?: undefined;
}

/** An obstacle that stands still in one lane, on a round the rider can steer, and is dodged by changing lane — #1820. */
export interface StandingObstacle {
  readonly kind: ObstacleKind;
  /** Its distance along the route, in metres: the odometer, as the rider's. */
  readonly along: number;
  /**
   * Where it stands across the road, in metres right of the centre line: one
   * of `steer.ts` §`LANE_OFFSETS_METRES`, or for a parked car (#2362) its
   * kerb lane's kerb side, {@link parkedCarStands}.
   */
  readonly stands: number;
  /** It comes from no kerb. @see CrossingObstacle.from */
  readonly from?: undefined;
  /** It waits for nothing. @see CrossingObstacle.startAfter */
  readonly startAfter?: undefined;
  /** It comes out to nowhere. @see LaneObstacle.to */
  readonly to?: undefined;
  /** It never rides along the road. @see LaneObstacle.rides */
  readonly rides?: undefined;
  /** It does not drive with the rider. @see SlowCarObstacle.pace */
  readonly pace?: undefined;
}

/** Points off the round's score. ⚠️ No other field: no grade, no power, no resistance (DL5). */
export interface Crash {
  readonly scoreDelta: number;
}

/** Where each obstacle stands, indexed as the round's obstacles. */
export interface ObstacleState {
  /** Ticks run since the round's start. */
  readonly tick: number;
  /** The tick each obstacle was set going on; `undefined` until the rider comes within sight of it. */
  readonly startedAt: readonly (number | undefined)[];
  /** Each obstacle has been crashed into: a second touch of it costs nothing. */
  readonly crashed: readonly boolean[];
}

export interface ObstacleInput {
  /**
   * The rider after this simulation step: its distance along the route, in
   * metres, its drawn lateral offset, in metres right of the centre line, and
   * its speed, in metres a second.
   */
  readonly rider: { readonly along: number; readonly lateral: number; readonly speed: number };
  readonly obstacles: readonly Obstacle[];
}

export interface ObstacleStep {
  readonly state: ObstacleState;
  /** One crash for each obstacle first touched on this tick; usually none. */
  readonly crashes: readonly Crash[];
}

function refuse(constraint: string): never {
  throw new RangeError(`Delivery obstacles: ${constraint}`);
}

/** The offset an obstacle crosses from and to: just off the carriageway, its whole width clear of it. */
function kerbOffset(shape: ObstacleShape): number {
  return CARRIAGEWAY_HALF_WIDTH_METRES + shape.halfWidth;
}

/**
 * How far a car pulling out drives along the road as it comes out, metres:
 * **8**, from where it waits off the kerb to where it stops in its kerb lane.
 * Its 2 m across the road over 8 m along it turn it at most 20.6° from the
 * road, a parallel-parked car's way out. This project's own number.
 *
 * Until this, the car crossed its 2 m sideways at 1.5 m/s facing along the
 * road with its wheels still: the owner, on the tablet, "just slid sideways
 * onto the road with a strange animation".
 */
export const PULL_OUT_RUN_METRES = 8;

/**
 * How long a car pulling out takes to drive out, seconds: **3.2**, so it
 * averages 2.5 m/s and peaks at 3.9 m/s (14 km/h), from standing to standing.
 * This project's own number.
 */
export const PULL_OUT_SECONDS = 3.2;

/**
 * The wheelbase a car pulling out's front wheels are steered for, metres:
 * **2.6**, between the three drawn bodies' own (2.50 to 2.69 m). A drawing's
 * number: nothing that meets the rider reads it.
 */
export const PULL_OUT_WHEELBASE_METRES = 2.6;

/**
 * How long before it moves a car pulling out turns its front wheels toward
 * the road, seconds: **0.6**, or all the time it has when its `startAfter` is
 * shorter, so the wheels never jump. A drawing only.
 */
export const PULL_OUT_STEER_READY_SECONDS = 0.6;

/**
 * How long before it stands a car pulling out straightens its front wheels,
 * seconds: **0.6**. Its path's curvature is not nought where it stops (a
 * smooth step's never is at its ends), so without this the wheels stood
 * turned about 26° toward the kerb for the rest of the round. A drawing only.
 */
export const PULL_OUT_STEER_SETTLE_SECONDS = 0.6;

/** A car pulling out, at one moment. @see carPullingOut */
export interface CarPullingOut {
  /** Its middle along the route, metres. */
  readonly along: number;
  /** Its middle across the road, metres right of the centre line. */
  readonly across: number;
  /** How far its nose is turned from the road's heading, radians, positive toward the rider's right. */
  readonly heading: number;
  /** How far along the road it has driven since it set off, metres: within 2 % of its path's length. */
  readonly travelled: number;
  /** Its speed over the ground, metres a second. */
  readonly speed: number;
  /** Its front wheels' angle, radians, positive to the car's own left. */
  readonly steer: number;
  /** How hard it is braking, `0` to `1`: nought until half way out, and nought again once it stands. */
  readonly braking: number;
}

/** Whether a lane hazard is a car pulling out, which drives out and stops in its lane. */
function pullsOut(obstacle: LaneObstacle): boolean {
  return obstacle.kind === 'car-pulling-out';
}

/**
 * How long a lane hazard takes to come out from off the kerb into its lane,
 * seconds: a car's {@link PULL_OUT_SECONDS}, anything else its way across at
 * its own speed.
 */
function laneEntrySeconds(obstacle: LaneObstacle): number {
  if (pullsOut(obstacle)) return PULL_OUT_SECONDS;
  const shape = OBSTACLE_KINDS[obstacle.kind];
  return (kerbOffset(shape) - Math.abs(obstacle.to)) / shape.speed;
}

/**
 * Where a car pulling out is, and how it is moving, `seconds` after it was
 * set going: it waits parallel to the road, off the kerb,
 * {@link PULL_OUT_RUN_METRES} short of `obstacle.along`; from its
 * `startAfter` it DRIVES out, forward and across together, gathering speed
 * and then braking over {@link PULL_OUT_SECONDS}; and it stops at
 * `obstacle.along` in its kerb lane, straight, where a parked car stands.
 *
 * Its path across the road is a smooth step of its way along it, so its nose
 * is along the road at both ends and turned toward the road between, and its
 * front wheels steer into the road first and back out of the turn after: the
 * path's own curvature at {@link PULL_OUT_WHEELBASE_METRES}. Before it moves
 * the wheels turn to where its first metre needs them, and they straighten
 * as it comes to stand ({@link PULL_OUT_STEER_SETTLE_SECONDS}).
 *
 * ⚠️ **What meets the rider is this car** ({@link obstacleFootprint}): this
 * place ({@link obstacleAlong}, {@link obstacleAcross}) and this heading, the
 * roster's rectangle turned as the drawn car is, met by an exact test
 * ({@link stepObstacles}). The hold-clear ({@link clearOfParkedCars}) and the
 * camera (`camera-clear.ts`) read the same rectangle. So the drawn car and
 * the car that costs a point are one, turned or not.
 */
export function carPullingOut(obstacle: LaneObstacle, seconds: number): CarPullingOut {
  const shape = OBSTACLE_KINDS[obstacle.kind];
  const kerb = kerbOffset(shape);
  const way = kerb - Math.abs(obstacle.to);
  const towardRight = obstacle.from === 'left' ? 1 : -1;
  const time = Math.min(1, Math.max(0, (seconds - obstacle.startAfter) / PULL_OUT_SECONDS));
  // Its share of the way out: gathering speed from standing, braking to standing.
  const out = time * time * (3 - 2 * time);
  // Across the road, a smooth step of the way along it: level at both ends.
  const across = way * out * out * (3 - 2 * out);
  const slope = (towardRight * way * 6 * out * (1 - out)) / PULL_OUT_RUN_METRES;
  const bend =
    (towardRight * way * (6 - 12 * out)) /
    (PULL_OUT_RUN_METRES * PULL_OUT_RUN_METRES) /
    (1 + slope * slope) ** 1.5;
  // The wheels turn in over the time it waits, at most the ready time...
  const readyWindow = Math.min(PULL_OUT_STEER_READY_SECONDS, obstacle.startAfter);
  const ready =
    readyWindow > 0
      ? Math.min(1, Math.max(0, 1 - (obstacle.startAfter - seconds) / readyWindow))
      : 1;
  // ...and straighten, eased, as it comes to stand.
  const left = Math.min(1, ((1 - time) * PULL_OUT_SECONDS) / PULL_OUT_STEER_SETTLE_SECONDS);
  const settle = left * left * (3 - 2 * left);
  return {
    along: obstacle.along - PULL_OUT_RUN_METRES * (1 - out),
    across: towardRight * (across - kerb),
    // `+ 0`: nought and never `-0`, from the right-hand kerb too.
    heading: Math.atan(slope) + 0,
    travelled: PULL_OUT_RUN_METRES * out,
    speed:
      ((PULL_OUT_RUN_METRES * 6 * time * (1 - time)) / PULL_OUT_SECONDS) *
      Math.sqrt(1 + slope * slope),
    // Turning toward the rider's right is a steer to the car's own right: negative.
    steer: -Math.atan(PULL_OUT_WHEELBASE_METRES * bend) * (time > 0 ? settle : ready) + 0,
    braking: time > 0.5 && time < 1 ? Math.sin(2 * Math.PI * (time - 0.5)) : 0,
  };
}

/**
 * The slow car's pace, as a share of the rider's: **0.3** to **0.45**, seeded
 * (ADR 0114 D-10.2). The author's proposal, to be tuned after a tablet ride,
 * as are {@link SLOW_CAR_PULL_OUT_METRES} and {@link SLOW_CAR_STRETCH_METRES}.
 */
export const SLOW_CAR_PACE = [0.3, 0.45] as const;

/** How far the rider is drawn to ride while the slow car comes out into its lane, metres: **20** (D-10.2). */
export const SLOW_CAR_PULL_OUT_METRES = 20;

/** The shortest stretch a slow car is placed in, metres: **180**, its 90 m of sight and its reach, with margin (D-10.6). */
export const SLOW_CAR_STRETCH_METRES = 180;

/** Where the slow car's middle holds its lane, metres right of the centre line: `moving-cars.ts` §`MOVING_CAR_LANE_METRES`, pinned by the test. */
export const SLOW_CAR_LANE_METRES = 2.05;

/** How far past the slow car's front the rider's back is when it is passed, metres: `moving-cars.ts` §`MOVING_CAR_CLEAR_METRES`, pinned by the test. */
export const SLOW_CAR_CLEAR_METRES = 1;

/** The slow car at one moment, in {@link CarPullingOut}'s terms. */
export type SlowCar = Pick<CarPullingOut, 'along' | 'across' | 'heading' | 'travelled' | 'steer'>;

/**
 * Where the slow car is, and how it is turned, once the rider has been drawn
 * `ridden` metres on from where it was set going ({@link sinceSetGoing}) —
 * ADR 0114 D-10.2. It drives `pace` of them, from where it waits; and over the
 * first {@link SLOW_CAR_PULL_OUT_METRES} its path crosses from off the kerb to
 * its lane by a smoother step, whose slope and bend are both nought at each
 * end, so its nose and its front wheels are straight as it sets off and once
 * it is out, and neither jumps.
 */
export function slowCarAt(obstacle: SlowCarObstacle, ridden: number): SlowCar {
  const gone = Math.max(0, ridden);
  const way = kerbOffset(OBSTACLE_KINDS['slow-car']) - obstacle.to;
  const run = obstacle.pace * SLOW_CAR_PULL_OUT_METRES;
  const out = Math.min(1, gone / SLOW_CAR_PULL_OUT_METRES);
  const left = 1 - out;
  // Toward the road's middle, so toward the rider's left: negative.
  const slope = (-way * 30 * out * out * left * left) / run;
  const bend = (-way * 60 * out * left * (1 - 2 * out)) / (run * run) / (1 + slope * slope) ** 1.5;
  return {
    along: obstacle.along + obstacle.pace * gone,
    across: obstacle.to + way * (1 - out * out * out * (10 - 15 * out + 6 * out * out)),
    heading: Math.atan(slope) + 0,
    travelled: obstacle.pace * gone,
    steer: -Math.atan(PULL_OUT_WHEELBASE_METRES * bend) + 0,
  };
}

/**
 * How far past where it set the slow car going the rider is drawn once they
 * have passed it, metres: their back {@link SLOW_CAR_CLEAR_METRES} past its
 * front. It closes at `1 − pace` of their way.
 */
export function slowCarPassedAfter(obstacle: SlowCarObstacle): number {
  const { halfLength } = OBSTACLE_KINDS['slow-car'];
  return (
    (MOVING_HAZARD_SIGHT_METRES + halfLength + RIDER_BEHIND_METRES + SLOW_CAR_CLEAR_METRES) /
    (1 - obstacle.pace)
  );
}

/**
 * How far along its own way obstacle `index` is: what {@link obstacleFootprint},
 * {@link obstacleAlong} and {@link obstacleAcross} place it by. For every kind
 * but one, the **seconds** since it was set going on the round's tick, plus
 * `sinceStep` of the tick being drawn. ⚠️ For a **slow car** (#4556), the
 * **metres** the rider has been drawn to ride since, from `riderAlong`, their
 * drawn distance (ADR 0094 D-2), and no clock. `undefined` while it waits.
 */
export function sinceSetGoing(
  obstacle: Obstacle,
  index: number,
  state: Pick<ObstacleState, 'tick' | 'startedAt'>,
  riderAlong: number,
  sinceStep = 0,
): number | undefined {
  const started = state.startedAt[index];
  if (started === undefined) return undefined;
  if (obstacle.pace !== undefined) {
    return Math.max(0, riderAlong - (obstacle.along - MOVING_HAZARD_SIGHT_METRES));
  }
  return (state.tick - started + sinceStep) * DELIVERY_TICK_SECONDS;
}

/**
 * What of an obstacle meets the rider, at one moment: a rectangle on the road,
 * its middle at {@link along} and {@link across}, its length turned
 * {@link heading} from the road's. @see obstacleFootprint
 */
export interface ObstacleFootprint {
  /** Its middle along the route, metres. */
  readonly along: number;
  /** Its middle across the road, metres right of the centre line. */
  readonly across: number;
  /** How far its length is turned from the road's heading, radians, positive toward the rider's right. */
  readonly heading: number;
  /** Half its length, metres. */
  readonly halfLength: number;
  /** Half its width, metres. */
  readonly halfWidth: number;
}

/**
 * What of `obstacle` meets the rider `seconds` after it was set going, or for
 * a slow car, metres ({@link sinceSetGoing}): its roster shape where it is,
 * along the road, except a car pulling out and a slow car, each its roster
 * shape turned as it is drawn ({@link carPullingOut}, {@link slowCarAt}).
 */
export function obstacleFootprint(obstacle: Obstacle, seconds: number): ObstacleFootprint {
  const { halfLength, halfWidth } = OBSTACLE_KINDS[obstacle.kind];
  if (obstacle.pace !== undefined || (obstacle.to !== undefined && pullsOut(obstacle))) {
    const car =
      obstacle.pace === undefined ? carPullingOut(obstacle, seconds) : slowCarAt(obstacle, seconds);
    return { along: car.along, across: car.across, heading: car.heading, halfLength, halfWidth };
  }
  return {
    along: obstacleAlong(obstacle, seconds),
    across: obstacleAcross(obstacle, seconds),
    heading: 0,
    halfLength,
    halfWidth,
  };
}

/** A footprint's four corners, `[along, across]` each, in order round it. */
export function footprintCorners(
  footprint: ObstacleFootprint,
): readonly (readonly [number, number])[] {
  const { along, across, heading, halfLength, halfWidth } = footprint;
  const cos = Math.cos(heading);
  const sin = Math.sin(heading);
  return (
    [
      [1, 1],
      [1, -1],
      [-1, -1],
      [-1, 1],
    ] as const
  ).map(([forward, side]) => [
    along + forward * halfLength * cos - side * halfWidth * sin,
    across + forward * halfLength * sin + side * halfWidth * cos,
  ]);
}

/** A stretch of road along it and across it, metres: the rider's box. */
export interface RoadBox {
  readonly back: number;
  readonly front: number;
  readonly low: number;
  readonly high: number;
}

/**
 * Whether `box` and `footprint` overlap by more than a touch: the separating
 * axis test on the four axes a box along the road and a turned rectangle
 * have, the road's two and the rectangle's two. Exact for any heading, and
 * the very test of two intervals along the road and across it when the
 * footprint is not turned.
 */
export function footprintMeets(footprint: ObstacleFootprint, box: RoadBox): boolean {
  const { along, across, heading, halfLength, halfWidth } = footprint;
  // Each tick meets every obstacle, so this allocates nothing.
  const cos = Math.cos(heading);
  const sin = Math.sin(heading);
  // The road's two axes: the rectangle's reach along and across the road.
  const alongReach = halfLength * Math.abs(cos) + halfWidth * Math.abs(sin);
  const acrossReach = halfLength * Math.abs(sin) + halfWidth * Math.abs(cos);
  if (!overlaps(along - alongReach, along + alongReach, box.back, box.front)) return false;
  if (!overlaps(across - acrossReach, across + acrossReach, box.low, box.high)) return false;
  if (sin === 0) return true;
  // The rectangle's own two axes: the box's reach on each, about its middle.
  const middleAlong = (box.back + box.front) / 2 - along;
  const middleAcross = (box.low + box.high) / 2 - across;
  const boxAlong = (box.front - box.back) / 2;
  const boxAcross = (box.high - box.low) / 2;
  const onLength = middleAlong * cos + middleAcross * sin;
  const lengthReach = boxAlong * Math.abs(cos) + boxAcross * Math.abs(sin);
  if (!overlaps(-halfLength, halfLength, onLength - lengthReach, onLength + lengthReach)) {
    return false;
  }
  const onWidth = -middleAlong * sin + middleAcross * cos;
  const widthReach = boxAlong * Math.abs(sin) + boxAcross * Math.abs(cos);
  return overlaps(-halfWidth, halfWidth, onWidth - widthReach, onWidth + widthReach);
}

/**
 * How far across the road `footprint` reaches within the stretch from `back`
 * to `front` along it, metres: its least and most, or `undefined` when it is
 * not in that stretch by more than a touch. The turned rectangle cut by the
 * stretch's two ends, so a rider held beside it is held beside the car drawn.
 */
export function footprintAcrossWithin(
  footprint: ObstacleFootprint,
  back: number,
  front: number,
): { readonly low: number; readonly high: number } | undefined {
  const corners = footprintCorners(footprint);
  const alongs = corners.map(([along]) => along);
  if (!overlaps(Math.min(...alongs), Math.max(...alongs), back, front)) return undefined;
  const acrosses: number[] = [];
  corners.forEach(([along, across], index) => {
    if (along >= back && along <= front) acrosses.push(across);
    const [nextAlong, nextAcross] = corners[(index + 1) % corners.length] as readonly [
      number,
      number,
    ];
    if (nextAlong === along) return;
    for (const end of [back, front]) {
      const share = (end - along) / (nextAlong - along);
      if (share > 0 && share < 1) acrosses.push(across + share * (nextAcross - across));
    }
  });
  return { low: Math.min(...acrosses), high: Math.max(...acrosses) };
}

/**
 * Where the middle of `obstacle` is across the road, `seconds` after it was
 * set going, in metres right of the centre line. Off the near kerb until its
 * `startAfter`, then crossing, then off the far kerb for good. #1814 draws it
 * here. A {@link StandingObstacle} is where it stands, at every moment, and a
 * slow car's `seconds` are metres ({@link sinceSetGoing}).
 */
export function obstacleAcross(obstacle: Obstacle, seconds: number): number {
  if (obstacle.stands !== undefined) return obstacle.stands;
  if (obstacle.pace !== undefined) return slowCarAt(obstacle, seconds).across;
  // A car pulling out drives out along its own path. @see carPullingOut
  if (obstacle.to !== undefined && pullsOut(obstacle)) {
    return carPullingOut(obstacle, seconds).across;
  }
  const shape = OBSTACLE_KINDS[obstacle.kind];
  const kerb = kerbOffset(shape);
  // #2364: a lane hazard stops in its lane, its whole way out from off the kerb.
  const way = obstacle.to === undefined ? 2 * kerb : kerb - Math.abs(obstacle.to);
  const travelled = Math.min(way, Math.max(0, (seconds - obstacle.startAfter) * shape.speed));
  const towardRight = obstacle.from === 'left' ? 1 : -1;
  return -towardRight * kerb + towardRight * travelled;
}

/**
 * Where the middle of `obstacle` is along the route, `seconds` after it was
 * set going, in metres — #2364: where it was placed, except another rider,
 * who rides toward the rider from the moment they are in their lane, and a
 * car pulling out, which drives up to where it was placed as it comes out
 * ({@link carPullingOut}), and a slow car, which drives on from there with the
 * rider ({@link slowCarAt}; its `seconds` are metres, {@link sinceSetGoing}).
 */
export function obstacleAlong(obstacle: Obstacle, seconds: number): number {
  if (obstacle.pace !== undefined) return slowCarAt(obstacle, seconds).along;
  if (obstacle.to === undefined) return obstacle.along;
  if (pullsOut(obstacle)) return carPullingOut(obstacle, seconds).along;
  if (obstacle.rides === 0) return obstacle.along;
  const inLane = obstacle.startAfter + laneEntrySeconds(obstacle);
  return obstacle.along + obstacle.rides * Math.max(0, seconds - inLane);
}

/**
 * The stretch of road an obstacle may be on, along the route, metres. @see obstacleReach
 */
export interface ObstacleReach {
  /** Its end nearer the start of the route. */
  readonly from: number;
  /** Its far end. */
  readonly to: number;
}

/**
 * Everywhere along the road `obstacle` can be drawn from the moment it is set
 * going until the rider has passed it, its whole length counted, at any rider
 * speed down to nought — #4553, ADR 0114 D-2.2: what `traffic.ts` keeps a
 * round's scenery cars off. A function of where it was placed and never of
 * the tick, so no car comes or goes by when a hazard was set going.
 *
 * - One that stands or crosses: where it was placed, right across the road.
 * - A **car pulling out**: from its kerb place, {@link PULL_OUT_RUN_METRES}
 *   short, to where it stops. Turned, it reaches no further either way: it is
 *   turned only between the two ({@link carPullingOut}).
 * - **Another rider**: from where they ride out back to where they have passed
 *   the rider, who may have stopped the moment they were set going,
 *   {@link obstacleSightMetres} short.
 * - A **slow car** (#4556, ADR 0114 D-10.6): from where it waits to its front
 *   when the rider has passed it ({@link slowCarPassedAfter}), at most about
 *   80 m on. Turned as it comes out, its back reaches no further.
 *
 * `traffic.test.ts` sweeps every kind of {@link OBSTACLE_KINDS} against it.
 */
export function obstacleReach(obstacle: Obstacle): ObstacleReach {
  const { halfLength } = OBSTACLE_KINDS[obstacle.kind];
  if (obstacle.pace !== undefined) {
    const passed = slowCarAt(obstacle, slowCarPassedAfter(obstacle)).along;
    return { from: obstacle.along - halfLength, to: passed + halfLength };
  }
  const to = obstacle.along + halfLength;
  if (obstacle.to === undefined) return { from: obstacle.along - halfLength, to };
  if (pullsOut(obstacle)) {
    return { from: obstacle.along - PULL_OUT_RUN_METRES - halfLength, to };
  }
  const passed = obstacle.along - obstacleSightMetres(obstacle) - RIDER_BEHIND_METRES;
  return { from: passed - 2 * halfLength, to };
}

/**
 * With the assist's obstacle setting `'fewer'`, one obstacle is kept in this many:
 * **2**, so half as many, about one in each 500 m. This project's own number,
 * for the owner's approval in #1813's pull request.
 */
export const FEWER_OBSTACLES_KEEP_ONE_IN = 2;

/**
 * On a round the rider can steer, the share of its obstacles that stand in a
 * lane rather than cross: **one in two**, seeded. This project's own number,
 * for the owner's approval in #1820's pull request.
 */
export const STANDING_OBSTACLE_SHARE = 0.5;

/** Folded into the round's seed for the obstacles' own stream: any constant the target pick does not use. */
const OBSTACLE_STREAM = 0x0b57_ac1e;

/**
 * The fewest obstacles a level round places on the normal setting — #2362,
 * the owner's ruling of 2026-11-08 on PR #2378 ("Level 1 always has 2 to 3
 * obstacles"): **2**. This project's own number.
 */
export const LEVEL_FEWEST_OBSTACLES = 2;

/**
 * The shortest stretch a level round's obstacle is placed in, metres — #2362:
 * twice {@link OBSTACLE_SIGHT_METRES}, so each still stands at least that far
 * into its stretch and from the one before. A span too short for
 * {@link LEVEL_FEWEST_OBSTACLES} such stretches places fewer; no level round
 * is that short (`levels/level-obstacles.test.ts` starts each shipped level's
 * real rounds over their real spans; `obstacles.test.ts` holds the cap on a
 * short span).
 */
export const LEVEL_SHORTEST_STRETCH_METRES = 2 * OBSTACLE_SIGHT_METRES;

/**
 * A level's obstacles (#2362): how many a kilometre, how many of them stand,
 * and the range the count is held to. A level round's count is its density
 * over the round's own span, rounded up, held to {@link fewest} and
 * {@link most}; the span is then cut into that many equal stretches, one
 * obstacle in each, so the one-in-each-stretch rule and the sight distance
 * hold as on a rider's own route.
 */
export interface ObstacleMix {
  /** Obstacles a kilometre; nought or less places none. */
  readonly perKilometre: number;
  /** The share of them that stand in a lane, from none to all. */
  readonly standingShare: number;
  /** The fewest a round places. */
  readonly fewest: number;
  /** The most a round places. */
  readonly most: number;
  /**
   * The share of them that are moving hazards (#2364), from none to all: a
   * level's moving density over its whole. Absent, none.
   */
  readonly movingShare?: number | undefined;
}

/**
 * A level round's mix (#2362): its static and moving hazards a kilometre
 * together, every static one standing, held to between
 * {@link LEVEL_FEWEST_OBSTACLES} and the density over the whole level's
 * length, rounded up: since #2969 Morning Round's 5 a kilometre on 2.1 km is
 * 2 to 11, and a round places its density over its own span, one every 200 m
 * of it. Since #2364 its moving hazards are their share of that count.
 */
export function levelObstacleMix(
  round: Pick<LevelRound, 'hazardsPerKilometre'>,
  lengthMetres: number,
): ObstacleMix {
  const { static: standing, moving } = round.hazardsPerKilometre;
  const perKilometre = standing + moving;
  const most = Math.max(LEVEL_FEWEST_OBSTACLES, Math.ceil((lengthMetres / 1000) * perKilometre));
  return {
    perKilometre,
    standingShare: 1,
    fewest: LEVEL_FEWEST_OBSTACLES,
    most,
    // #2364: that share of the round's slots are moving hazards.
    movingShare: perKilometre > 0 ? moving / perKilometre : 0,
  };
}

/**
 * How many of a level round's `count` slots are moving hazards — #2969: its
 * share of them, rounded to the nearest, so a round of a given count always
 * has the same number. It was a seeded coin a slot before, so a round could
 * draw all of them moving and stand no car at all.
 */
export function levelMovingCount(mix: ObstacleMix, count: number): number {
  return Math.round(count * (mix.movingShare ?? 0));
}

/**
 * How many of a level round's `standing` obstacles are parked cars — #2969:
 * {@link LEVEL_PARKED_CAR_SHARE} of them, rounded up.
 */
export function levelCarCount(standing: number): number {
  return Math.ceil(standing * LEVEL_PARKED_CAR_SHARE);
}

/**
 * The `chosen` of `count` slots drawn lowest on draw `draw` of each slot's
 * hash: a seeded choice of exactly that many. Ties, which a 32-bit draw all
 * but never makes, go to the earlier slot.
 */
function seededChoice(
  base: number,
  slots: readonly number[],
  chosen: number,
  draw: number,
): ReadonlySet<number> {
  const ranked = [...slots].sort(
    (a, b) => uniformFrom(mixInto(base, a), draw) - uniformFrom(mixInto(base, b), draw) || a - b,
  );
  return new Set(ranked.slice(0, chosen));
}

export interface ObstaclePlacementInput {
  /** The rider's odometer reading when the round starts, metres. */
  readonly from: number;
  /** The odometer reading the round ends at, metres. */
  readonly to: number;
}

/**
 * Place the round's obstacles between `from` and `to` from the round's `seed`
 * (#1808's,
 * drawn when the round starts and never stored), one in each stretch of the
 * span: on a rider's own route each whole {@link OBSTACLE_SPACING_METRES} of
 * road; on a level, the span cut into {@link levelObstacleMix}'s count, its
 * density over the span rounded up and held to its fewest and most, each
 * stretch at least {@link LEVEL_SHORTEST_STRETCH_METRES}. The same seed and
 * input give the same obstacles. The first stands at least
 * {@link OBSTACLE_SIGHT_METRES} past `from`, so none is in sight at the start.
 * `setting` is the assist's (#1813): `'fewer'` keeps one in
 * {@link FEWER_OBSTACLES_KEEP_ONE_IN} of these, and `'none'` places none.
 * `steering` is whether the rider can change lane (#1820): with it,
 * {@link STANDING_OBSTACLE_SHARE} of them stand in a seeded lane, each at the
 * distance and of the kind it would have been; without it, none does.
 * `mix` is a level's (#2362): its count and stretch as above, its share how
 * many stand, and a standing one is one of {@link LEVEL_STANDING_KINDS}, a
 * parked car always in a kerb lane. Without it, as before.
 */
export function placeObstacles(
  input: ObstaclePlacementInput,
  seed: number,
  setting: ObstacleSetting = 'normal',
  steering = false,
  mix?: ObstacleMix,
): readonly Obstacle[] {
  const { from, to } = input;
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffff_ffff) {
    refuse('the seed is a whole number from 0 to 2³² − 1');
  }
  if (!Number.isFinite(from) || !Number.isFinite(to) || to < from) {
    refuse('the round runs from a finite distance to one no shorter');
  }
  if (mix !== undefined && !(mix.perKilometre > 0)) return [];
  // A level's count is held to its range (#2362), the span cut into that many stretches.
  const count =
    mix === undefined
      ? Math.floor((to - from) / OBSTACLE_SPACING_METRES)
      : Math.min(
          Math.floor((to - from) / LEVEL_SHORTEST_STRETCH_METRES),
          Math.max(
            mix.fewest,
            Math.min(mix.most, Math.ceil(((to - from) / 1000) * mix.perKilometre)),
          ),
        );
  const spacing = mix === undefined ? OBSTACLE_SPACING_METRES : (to - from) / Math.max(1, count);
  const standingShare = mix === undefined ? STANDING_OBSTACLE_SHARE : mix.standingShare;
  // Its own stream of the round's seed, so obstacles do not follow the target pick.
  const base = mixInto(fmix32(seed), OBSTACLE_STREAM);
  const slots = Array.from({ length: count }, (_, slot) => slot);
  // #2364, #2969: a level's moving hazards, exactly their share of the slots,
  // which ones from a draw nothing else reads; then three in four of the
  // standing rest parked cars, which ones from the kind's own draw.
  const moving =
    steering && mix !== undefined
      ? seededChoice(base, slots, levelMovingCount(mix, count), 7)
      : new Set<number>();
  const standing = slots.filter(
    (slot) => steering && !moving.has(slot) && uniformFrom(mixInto(base, slot), 4) < standingShare,
  );
  const cars =
    mix === undefined
      ? new Set<number>()
      : seededChoice(base, standing, levelCarCount(standing.length), 6);
  // #4556: which of them are slow cars, each with a stretch that can hold it.
  const drivers = slots.filter((slot) => moving.has(slot) && drawsSlowCar(mixInto(base, slot)));
  const { slow, startOf, lengthOf } = stretchesFor(drivers, count, from, to, spacing);
  const obstacles: Obstacle[] = [];
  for (const slot of slots) {
    const hash = mixInto(base, slot);
    const [start, length] = [startOf(slot), lengthOf(slot)];
    if (moving.has(slot)) {
      obstacles.push(
        movingHazard(slow.has(slot) ? 'slow-car' : otherKind(hash), hash, start, length),
      );
      continue;
    }
    const kind = CROSSING_OBSTACLE_KINDS[
      Math.floor(uniformFrom(hash, 1) * CROSSING_OBSTACLE_KINDS.length)
    ] as ObstacleKind;
    const along =
      start + OBSTACLE_SIGHT_METRES + uniformFrom(hash, 0) * (length - OBSTACLE_SIGHT_METRES);
    if (steering && uniformFrom(hash, 4) < standingShare) {
      // #2969: a level's are its seeded cars, and bins the rest.
      const stands =
        mix === undefined ? kind : (LEVEL_STANDING_KINDS[cars.has(slot) ? 0 : 1] as ObstacleKind);
      // A parked car stands at the kerb: in the first lane or the last, never
      // the middle, and at its kerb side rather than on its middle.
      if (stands === 'parked-car') {
        const side = uniformFrom(hash, 5) < 0.5 ? 'left' : 'right';
        obstacles.push({ kind: stands, along, stands: parkedCarStands(side) });
        continue;
      }
      const lane = Math.floor(uniformFrom(hash, 5) * LANE_OFFSETS_METRES.length);
      obstacles.push({ kind: stands, along, stands: LANE_OFFSETS_METRES[lane] as number });
      continue;
    }
    const shape = OBSTACLE_KINDS[kind];
    const onTime =
      ON_TIME_SLOWEST_METRES_PER_SECOND +
      uniformFrom(hash, 3) *
        (ON_TIME_FASTEST_METRES_PER_SECOND - ON_TIME_SLOWEST_METRES_PER_SECOND);
    obstacles.push({
      kind,
      along,
      from: uniformFrom(hash, 2) < 0.5 ? 'left' : 'right',
      startAfter: OBSTACLE_SIGHT_METRES / onTime - kerbOffset(shape) / shape.speed,
    });
  }
  if (setting === 'none') return [];
  if (setting === 'fewer') {
    return obstacles.filter((_, slot) => slot % FEWER_OBSTACLES_KEEP_ONE_IN === 0);
  }
  return obstacles;
}

/** The moving hazards any stretch can hold: every one but the slow car (#4556). */
const STANDARD_MOVING_KINDS: readonly ObstacleKind[] = Object.freeze(
  MOVING_HAZARD_KINDS.filter((kind) => kind !== 'slow-car'),
);

/**
 * Whether a moving hazard drawn from `hash` is a slow car, where there is room
 * for one — #4556: one in {@link MOVING_HAZARD_KINDS}' length, so the four
 * kinds have an equal share (ADR 0114 D-10.10). A draw of its own, so every
 * hazard that is not one is the kind it was before there were slow cars.
 */
function drawsSlowCar(hash: number): boolean {
  return uniformFrom(hash, 9) < 1 / MOVING_HAZARD_KINDS.length;
}

/** The kind of a moving hazard drawn from `hash` that is not a slow car, each an equal share. */
function otherKind(hash: number): ObstacleKind {
  return STANDARD_MOVING_KINDS[
    Math.floor(uniformFrom(hash, 8) * STANDARD_MOVING_KINDS.length)
  ] as ObstacleKind;
}

/** A round's stretches, and which of them hold a slow car. @see stretchesFor */
interface Stretches {
  readonly slow: ReadonlySet<number>;
  readonly startOf: (slot: number) => number;
  readonly lengthOf: (slot: number) => number;
}

/**
 * The round's `count` stretches from `from` to `to`, `drivers` the slots that
 * drew a slow car — #4556, ADR 0114 D-10.6. They are equal, `spacing` long,
 * unless a slow car needs more: its way is {@link SLOW_CAR_STRETCH_METRES},
 * and every shipped level with moving hazards places one obstacle each 143 to
 * 167 m. Then each slow car's stretch is that long and the others share what
 * is left equally, none under {@link LEVEL_SHORTEST_STRETCH_METRES}. So the
 * count, the density and every obstacle's own room are what they were. A slow
 * car there is no room for is not one: its slot draws another kind.
 */
function stretchesFor(
  drivers: readonly number[],
  count: number,
  from: number,
  to: number,
  spacing: number,
): Stretches {
  const wide = SLOW_CAR_STRETCH_METRES;
  if (drivers.length === 0 || spacing >= wide) {
    return {
      slow: new Set(drivers),
      startOf: (slot) => from + slot * spacing,
      lengthOf: () => spacing,
    };
  }
  const shortest = LEVEL_SHORTEST_STRETCH_METRES;
  const room = Math.floor((to - from - count * shortest) / (wide - shortest));
  const held = drivers.slice(0, Math.max(0, room));
  const slow = new Set(held);
  const rest = (to - from - held.length * wide) / (count - held.length);
  return {
    slow,
    startOf: (slot) => {
      const before = held.filter((each) => each < slot).length;
      return from + before * wide + (slot - before) * rest;
    },
    lengthOf: (slot) => (slow.has(slot) ? wide : rest),
  };
}

/**
 * A moving hazard in the stretch from `start`, `spacing` long — #2364: at
 * least {@link MOVING_HAZARD_SIGHT_METRES} into it, so it is out of sight at
 * the stretch's start, and another rider's whole way toward the rider, from
 * the moment they are set going until they meet, is inside the stretch, where
 * no other obstacle is. Its kind ({@link drawsSlowCar}, {@link otherKind}) and kerb are the seed's.
 *
 * - A **dog** crosses the whole road as a crossing obstacle does, timed so a
 *   rider at their seeded on-time speed meets it on the centre line.
 * - A **car pulling out** drives out ({@link carPullingOut}) and stops in its
 *   kerb lane where a parked car stands ({@link parkedCarStands}), out before a rider at
 *   {@link ON_TIME_FASTEST_METRES_PER_SECOND} reaches it.
 * - **Another rider** rides out into the middle of their kerb lane as soon as
 *   they are set going, then toward the rider at
 *   {@link ONCOMING_RIDER_METRES_PER_SECOND}.
 * - A **slow car** (#4556, ADR 0114 D-10.6) waits off the right-hand kerb as
 *   far into the stretch as leaves its whole reach inside it, at a seeded
 *   {@link SLOW_CAR_PACE}. Only a stretch of {@link SLOW_CAR_STRETCH_METRES}
 *   or more is given one ({@link stretchesFor}).
 */
function movingHazard(kind: ObstacleKind, hash: number, start: number, spacing: number): Obstacle {
  if (kind === 'slow-car') {
    const [slowest, fastest] = SLOW_CAR_PACE;
    const pace = slowest + uniformFrom(hash, 3) * (fastest - slowest);
    const car = { kind, along: 0, from: 'right', to: SLOW_CAR_LANE_METRES, pace } as const;
    const room = spacing - MOVING_HAZARD_SIGHT_METRES - obstacleReach(car).to;
    return { ...car, along: start + MOVING_HAZARD_SIGHT_METRES + uniformFrom(hash, 0) * room };
  }
  const along =
    start +
    MOVING_HAZARD_SIGHT_METRES +
    uniformFrom(hash, 0) * (spacing - MOVING_HAZARD_SIGHT_METRES);
  const from = uniformFrom(hash, 2) < 0.5 ? 'left' : 'right';
  const shape = OBSTACLE_KINDS[kind];
  if (kind === 'dog') {
    const onTime =
      ON_TIME_SLOWEST_METRES_PER_SECOND +
      uniformFrom(hash, 3) *
        (ON_TIME_FASTEST_METRES_PER_SECOND - ON_TIME_SLOWEST_METRES_PER_SECOND);
    return {
      kind,
      along,
      from,
      startAfter: MOVING_HAZARD_SIGHT_METRES / onTime - kerbOffset(shape) / shape.speed,
    };
  }
  if (kind === 'car-pulling-out') {
    const to = parkedCarStands(from);
    // It drives out, and is standing in its lane this long after it sets off.
    const out = PULL_OUT_SECONDS;
    return {
      kind,
      along,
      from,
      startAfter:
        uniformFrom(hash, 3) *
        Math.max(0, MOVING_HAZARD_SIGHT_METRES / ON_TIME_FASTEST_METRES_PER_SECOND - out),
      to,
      rides: 0,
    };
  }
  const lane = from === 'left' ? 0 : LANE_OFFSETS_METRES.length - 1;
  return {
    kind,
    along,
    from,
    startAfter: 0,
    to: LANE_OFFSETS_METRES[lane] as number,
    rides: -ONCOMING_RIDER_METRES_PER_SECOND,
  };
}

/** A round's obstacles, none set going and none crashed into. */
export function startObstacles(obstacles: readonly Obstacle[]): ObstacleState {
  return {
    tick: 0,
    startedAt: obstacles.map(() => undefined),
    crashed: obstacles.map(() => false),
  };
}

/** Two closed intervals overlap by more than a touch. */
function overlaps(lowA: number, highA: number, lowB: number, highB: number): boolean {
  return lowA < highB && lowB < highA;
}

/**
 * Run one tick: set going any obstacle the rider has come within sight of,
 * then report a crash for each obstacle the rider touched on it that it had
 * not touched before. A crash is counted once per obstacle.
 */
export function stepObstacles(state: ObstacleState, input: ObstacleInput): ObstacleStep {
  const { rider, obstacles } = input;
  if (
    !Number.isFinite(rider.along) ||
    !Number.isFinite(rider.lateral) ||
    !Number.isFinite(rider.speed) ||
    rider.speed < 0
  ) {
    refuse(
      'the rider needs a finite distance and lateral offset, and a finite speed not below zero',
    );
  }
  if (obstacles.length !== state.crashed.length || obstacles.length !== state.startedAt.length) {
    refuse('the state is for a different number of obstacles');
  }
  const tick = state.tick + 1;
  const startedAt = [...state.startedAt];
  const crashed = [...state.crashed];
  const crashes: Crash[] = [];
  const riderBack = rider.along - rider.speed * DELIVERY_TICK_SECONDS - RIDER_BEHIND_METRES;
  const riderFront = rider.along + RIDER_AHEAD_METRES;
  obstacles.forEach((obstacle, index) => {
    if (
      startedAt[index] === undefined &&
      rider.along >= obstacle.along - obstacleSightMetres(obstacle)
    ) {
      startedAt[index] = tick;
    }
    const since = sinceSetGoing(obstacle, index, { tick, startedAt }, rider.along);
    if (since === undefined || crashed[index] === true) return;
    // Its roster shape where it is now (#2364: another rider comes toward the
    // rider), or a car pulling out's or a slow car's turned as it is drawn.
    const meets = footprintMeets(obstacleFootprint(obstacle, since), {
      back: riderBack,
      front: riderFront,
      low: rider.lateral - RIDER_HALF_WIDTH_METRES,
      high: rider.lateral + RIDER_HALF_WIDTH_METRES,
    });
    if (!meets) return;
    crashed[index] = true;
    crashes.push({ scoreDelta: CRASH_SCORE_DELTA });
  });
  return { state: { tick, startedAt, crashed }, crashes };
}

/** Where a steered rider is drawn, and the lane they steer to: `lanes.ts` §`SteerState`'s shape. */
export interface DrawnLane {
  readonly lane: number;
  readonly offset: number;
}

/**
 * #2362: the rider moved clear of every parked car they have crashed into
 * and are still beside, or `undefined` when they are inside none. A crash is
 * drawn as one, not as a ride through the car: the rider's drawn place is the
 * car's road side, {@link PARKED_CAR_CLEARANCE_METRES} from it. **Only the
 * drawn offset moves**: the lane the rider steers to is theirs, kept as it
 * was (round 3 of PR #2378's review), so once past the car they ease back to
 * it at the steering's own speed. Their distance and speed are the
 * simulation's (ADR 0065 D-11). ⚠️ **Held by the car's width plus the
 * clearance** since #2396: a rider at the clearance who steers back toward the
 * car by any amount is beside it again and held, so the clearance may be more
 * than one tick's lane step without the rider drifting out of the hold and
 * back, a sawtooth every few ticks. A car not yet touched is left to
 * {@link stepObstacles}, which counts it. While a rider is held clear,
 * `ride-round.ts` meets every other obstacle at the lane they steer to, not at
 * the moved offset, so the move-aside never scores a crash of its own.
 */
export function clearOfParkedCars(
  obstacles: readonly Obstacle[],
  state: ObstacleState,
  rider: { readonly along: number; readonly lane: number; readonly offset: number },
): DrawnLane | undefined {
  let moved: DrawnLane | undefined;
  obstacles.forEach((obstacle, index) => {
    // #2364: a car pulling out is a parked car's body too, drawn as one is,
    // and so since #4556 is a slow car.
    const car =
      (obstacle.kind === 'parked-car' && obstacle.stands !== undefined) ||
      obstacle.kind === 'car-pulling-out' ||
      obstacle.kind === 'slow-car';
    if (!car || state.crashed[index] !== true) return;
    // A car pulling out, or a slow car, is beside the rider where it has
    // driven to, turned as it is drawn and as it was met (stepObstacles).
    const since = sinceSetGoing(obstacle, index, state, rider.along) ?? 0;
    const footprint = obstacleFootprint(obstacle, since);
    const beside = footprintAcrossWithin(
      footprint,
      rider.along - RIDER_BEHIND_METRES,
      rider.along + RIDER_AHEAD_METRES,
    );
    if (beside === undefined) return;
    const offset = moved?.offset ?? rider.offset;
    // #2396: the car widened by the clearance, so a rider held at it, who
    // steers back toward the car by any amount, is inside again and held.
    if (
      !overlaps(
        offset - RIDER_HALF_WIDTH_METRES,
        offset + RIDER_HALF_WIDTH_METRES,
        beside.low - PARKED_CAR_CLEARANCE_METRES,
        beside.high + PARKED_CAR_CLEARANCE_METRES,
      )
    ) {
      return;
    }
    // Its road side, beside the rider: the car's side nearer the centre line.
    const reach = RIDER_HALF_WIDTH_METRES + PARKED_CAR_CLEARANCE_METRES;
    moved = {
      lane: rider.lane,
      offset: footprint.across > 0 ? beside.low - reach : beside.high + reach,
    };
  });
  return moved;
}

/**
 * A rider a crash is drawing down, as an oncoming rider steers round them —
 * #3077: where they are drawn along the road and across it, and the side
 * they fell to (`crash-look.ts` §`CrashSide`, `1` the rider's right).
 */
export interface HeldRider {
  readonly along: number;
  readonly lateral: number;
  readonly fallenTo: 1 | -1;
  /** How long the crash has been drawn, seconds, on `GameView`'s crash clock. */
  readonly seconds: number;
}

/**
 * How much room an oncoming rider leaves a rider lying on the road, side to
 * side, metres — #3077: **0.5**, between the held rider's half width and the
 * oncoming rider's. This project's own number, a drawing only.
 */
export const ONCOMING_PASSING_GAP_METRES = 0.5;

/**
 * How far along the road an oncoming rider takes to steer out round a held
 * rider, and back in after them, metres — #3077: **4**, 0.8 s at
 * {@link ONCOMING_RIDER_METRES_PER_SECOND}, so the swerve is drawn and not a
 * jump. This project's own number, a drawing only.
 */
export const ONCOMING_SWERVE_METRES = 4;

/**
 * How tall the bicycle that falls is, metres — #3077: **1**, so lying at
 * `CRASH_LEAN_RADIANS` it covers this times the lean's sine to the side they
 * fell to. This project's own number, a drawing only.
 */
export const ONCOMING_FALLEN_BICYCLE_METRES = 1;

/**
 * How long an oncoming rider already level with the rider when the crash
 * starts takes to steer clear, seconds — #3077: **0.25**. The rider it crashed
 * into is level with them by the very contact, so its swerve is eased in over
 * this from the crash, not cut to in a frame. This project's own number, a
 * drawing only.
 */
export const ONCOMING_SWERVE_SECONDS = 0.25;

/**
 * Where `obstacle` is DRAWN across the road `seconds` after it was set going,
 * metres right of the centre line — #3077, ADR 0094 D-3.3: an oncoming rider
 * steers round a rider a crash holds (`held`), on the side away from the one
 * they fell to, which is the road's middle (`crash-look.ts` §`crashSideFor`),
 * so it is never drawn passing through them. It eases out over
 * {@link ONCOMING_SWERVE_METRES} before it is level with them, is
 * {@link ONCOMING_PASSING_GAP_METRES} clear of them while level, and eases
 * back after; one level with them as the crash starts eases out over
 * {@link ONCOMING_SWERVE_SECONDS}. Every other obstacle, an oncoming rider already clear of them,
 * and any obstacle with nobody held, is where {@link obstacleAcross} puts it.
 *
 * **A drawing only**, as {@link clearOfParkedCars} is: {@link stepObstacles}
 * meets the obstacle at {@link obstacleAcross}, and no contact is counted
 * while the rider is down (`ride-round.ts`, D-3.3) anyway.
 */
export function drawnObstacleAcross(
  obstacle: Obstacle,
  seconds: number,
  held: HeldRider | undefined,
): number {
  const across = obstacleAcross(obstacle, seconds);
  if (held === undefined || obstacle.kind !== 'oncoming-rider') return across;
  const { halfLength, halfWidth } = OBSTACLE_KINDS[obstacle.kind];
  const along = obstacleAlong(obstacle, seconds);
  // How far apart along the road the two are: nought while they are level.
  const apart = Math.max(
    0,
    held.along - RIDER_BEHIND_METRES - (along + halfLength),
    along - halfLength - (held.along + RIDER_AHEAD_METRES),
  );
  if (apart >= ONCOMING_SWERVE_METRES) return across;
  const passes = -held.fallenTo;
  const clear =
    held.lateral + passes * (RIDER_HALF_WIDTH_METRES + halfWidth + ONCOMING_PASSING_GAP_METRES);
  // Already clear on the passing side: it rides on where it is.
  if ((across - clear) * passes >= 0) return across;
  // Or already clear on the side they fell to, past what the fallen bicycle
  // covers: it was never going through them, so it is not pulled across.
  const fallenClear =
    held.lateral +
    held.fallenTo * (ONCOMING_FALLEN_BICYCLE_METRES * Math.sin(CRASH_LEAN_RADIANS) + halfWidth);
  if ((across - fallenClear) * held.fallenTo >= 0) return across;
  // Eased in by distance as it comes up to them and by time from the crash.
  const share =
    (1 - apart / ONCOMING_SWERVE_METRES) *
    Math.min(1, Math.max(0, held.seconds) / ONCOMING_SWERVE_SECONDS);
  // Smoothstep: no jump as the swerve starts or as it ends.
  return across + (clear - across) * share * share * (3 - 2 * share);
}

/** One change to the round's score, in the order it happened: a delivery, a point on, or a crash. */
export type ScoreChange = 'delivery' | Crash;

/**
 * The round's score after `change`: a delivery is a point on, a crash its
 * {@link Crash.scoreDelta}, and the score is never below nought at any moment,
 * so a crash at nought costs nothing. `ride-round.ts` (#1816) reports a
 * delivery here only when `throw.ts` §`stepThrows` landed one on a house.
 */
export function scoreAfter(score: number, change: ScoreChange): number {
  return Math.max(0, score + (change === 'delivery' ? 1 : change.scoreDelta));
}

/** The round's score after `changes`, in order, from nought: {@link scoreAfter} at each. */
export function roundScore(changes: readonly ScoreChange[]): number {
  return changes.reduce(scoreAfter, 0);
}
