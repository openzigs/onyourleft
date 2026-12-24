// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * A group going round a turnaround — #4796, `group-turn.ts` and
 * `scene.ts` §`groupTurnOf`.
 *
 * The owner's tablet showed three riders of a group standing in each other at
 * the tip of an out-and-back, leaning in opposite directions. Measured on
 * `main` at 97663ed41 on `route-fixtures-testing.ts` §`reversalRoute(172)`,
 * a line of six at 20 km/h and 2.4 m from wheel to wheel: with the rider 8 m
 * before the turn, three riders stood within 1.6 m of each other facing
 * −6°, −32° and −179°, leaning 23° to 33°; four metres on, two were 0.9 m
 * apart.
 *
 * The rides here are `sceneFrame`'s own riders and camera
 * (`chase-camera-testing.ts` §`riddenFrame`, held to `sceneFrame` on a sample
 * of the frames), every quarter metre through the turn. Every route is
 * arithmetic; none is a real place.
 */

import { describe, expect, it } from 'vitest';

import { metres, metresPerSecond } from '@onyourleft/domain';

import { combinedLean, RIDER_HALF_WIDTH_METRES } from './bicycle';
import { expectSceneFrameAgrees, riddenFrame } from './chase-camera-testing';
import {
  GROUP_TURN_EASE_METRES,
  GROUP_TURN_LANE_SHARE,
  GROUP_TURN_LEAN_RADIANS,
  GROUP_TURN_ONTO_METRES,
  GROUP_TURN_RADIUS_METRES,
  GROUP_TURN_REACH_METRES,
  groupTurnPlace,
  type GroupTurnPlace,
} from './group-turn';
import type { RiderMarker } from './port';
import { distanceToDrawnRoad } from './road-grid';
import { backAndForthRoute, headedReversalRoute, reversalRoute } from './route-fixtures-testing';
import type { RaceBotInput, SceneInput } from './scene';
import { corridorOrigin, ROAD_WIDTH_METRES } from './terrain';
import { TURNING_PLACE_FLAT_METRES } from './turning-place';
import { routeTurnarounds, type Turnaround } from './turnarounds';
import {
  bicyclesApart,
  frameAt,
  inputAt,
  pastTheTip,
  roadHeightAt,
  turnedRoute,
  turningPlacesOf,
  type TurnedRoute,
} from './turnaround-testing';

const DEGREES = Math.PI / 180;

/** A group's pace: 20 km/h. */
const PACE = 20 / 3.6;

/** `packages/domain` §`GROUP_LINE_SPACING_METRES`: a line's odometers, wheel to wheel. */
const LINE_SPACING = 2.4;

/** `lanes.ts` §`LANE_OFFSETS_METRES`: the pull-off lane, left of the line. */
const PULL_OFF = -1.75;

const ROUTES: readonly (readonly [string, TurnedRoute])[] = [
  ['172° to the right', turnedRoute(reversalRoute(172))],
  ['172° to the left', turnedRoute(reversalRoute(172, 'left'))],
  ['180°, straight back', turnedRoute(reversalRoute(180))],
  [
    'a slanting heading, the turn inside a step of the grid',
    turnedRoute(headedReversalRoute({ bearing: 213, out: 803, back: 597, hand: 'left' })),
  ],
  [
    '21 km from the origin, on a slanting heading',
    turnedRoute(headedReversalRoute({ bearing: 63, out: 21_003, back: 597 })),
  ],
];

/** One way a group is arranged: each bot's odometer from the rider's, and the rider's lane. */
interface Formation {
  readonly name: string;
  readonly bots: readonly number[];
  readonly lane: number;
}

const FORMATIONS: readonly Formation[] = [
  {
    name: 'the rider last in a line of six',
    bots: [1, 2, 3, 4, 5].map((place) => place * LINE_SPACING),
    lane: 0,
  },
  {
    name: 'the rider pulled off, level with the third of the line',
    bots: [-2, -1, 0, 1, 2].map((place) => place * LINE_SPACING),
    lane: PULL_OFF,
  },
  {
    name: 'the rider to the right, level with the gap between two of the line',
    bots: [-1.5, -0.5, 0.5, 1.5, 2.5].map((place) => place * LINE_SPACING),
    lane: -PULL_OFF,
  },
];

/** A group ride's frame: the rider `distance` along, the bots as `formation` has them. */
function groupInput(
  route: TurnedRoute,
  distance: number,
  formation: Formation,
  speed = PACE,
): SceneInput {
  const base = inputAt(route, distance);
  const raceBots: RaceBotInput[] = formation.bots.map((ahead) => ({
    distanceMetres: distance + ahead,
    speedMetresPerSecond: speed,
    lateralMetres: 0,
    swayMetresPerSecond: 0,
    laidOut: true,
  }));
  return {
    ...base,
    state: {
      ...base.state,
      ride: { distance: metres(distance), speed: metresPerSecond(speed) },
    },
    groupRide: true,
    steeredLateral: formation.lane,
    steeredSway: 0,
    raceBots,
  };
}

/** What a ride through the turn drew, frame by frame. */
interface Ridden {
  /** The least open road between any two bicycles on any frame, metres; below nought they overlap. */
  readonly leastApart: number;
  /** The most any rider leaned within reach of the turn, radians. */
  readonly mostLean: number;
  /** The least and most any rider moved over the ground for a metre of odometer. */
  readonly leastPace: number;
  readonly mostPace: number;
  /** The most any rider's heading turned in a metre of odometer, radians. */
  readonly mostTurn: number;
  /** How far the furthest bar end was off the tarmac, metres; nought or less is on it. */
  readonly offTheTarmac: number;
  /** How far the camera stood from the rider it pivots on within the turn, metres. */
  readonly cameraOff: number;
}

const STEP = 0.25;

function rideThrough(route: TurnedRoute, formation: Formation, speed = PACE): Ridden {
  const { turn, profile, origin } = route;
  let leastApart = Number.POSITIVE_INFINITY;
  let mostLean = 0;
  let leastPace = Number.POSITIVE_INFINITY;
  let mostPace = 0;
  let mostTurn = 0;
  let offTheTarmac = Number.NEGATIVE_INFINITY;
  let cameraOff = 0;
  let before: readonly RiderMarker[] | undefined;
  for (let from = -45; from <= 45; from += STEP) {
    const input = groupInput(route, turn.along + from, formation, speed);
    const frame = riddenFrame(input);
    if (from === -45 || from === -6 || from === 0 || from === 3 || from === 20) {
      expectSceneFrameAgrees(input, frame);
    }
    const { markers } = frame;
    expect(markers).toHaveLength(formation.bots.length + 1);
    for (let one = 0; one < markers.length; one += 1) {
      const marker = markers[one] as RiderMarker;
      for (let other = one + 1; other < markers.length; other += 1) {
        leastApart = Math.min(leastApart, bicyclesApart(marker, markers[other] as RiderMarker));
      }
      mostLean = Math.max(mostLean, Math.abs(combinedLean(marker.lean, marker.bodyLean)));
      const onRoad =
        distanceToDrawnRoad(profile, origin, marker.x, marker.z, 20) +
        RIDER_HALF_WIDTH_METRES -
        ROAD_WIDTH_METRES / 2;
      const onPlace =
        Math.hypot(marker.x - turn.tipX, marker.z - turn.tipZ) +
        RIDER_HALF_WIDTH_METRES -
        TURNING_PLACE_FLAT_METRES;
      offTheTarmac = Math.max(offTheTarmac, Math.min(onRoad, onPlace));
      const was = before?.[one];
      if (was !== undefined) {
        const pace = Math.hypot(marker.x - was.x, marker.z - was.z) / STEP;
        leastPace = Math.min(leastPace, pace);
        mostPace = Math.max(mostPace, pace);
        const turned = Math.acos(
          Math.max(
            -1,
            Math.min(1, marker.headingX * was.headingX + marker.headingZ * was.headingZ),
          ),
        );
        mostTurn = Math.max(mostTurn, turned / STEP);
      }
    }
    if (from >= -turn.before && from <= turn.after) {
      const rider = markers[0] as RiderMarker;
      cameraOff = Math.max(
        cameraOff,
        Math.hypot(frame.camera.x - rider.x, frame.camera.z - rider.z),
        Math.hypot(frame.camera.headingX - rider.headingX, frame.camera.headingZ - rider.headingZ),
      );
    }
    before = markers;
  }
  return { leastApart, mostLean, leastPace, mostPace, mostTurn, offTheTarmac, cameraOff };
}

describe('a group goes round a turnaround without standing in each other — #4796', () => {
  describe.each(ROUTES)('%s', (_name, route) => {
    it.each(FORMATIONS)('$name', (formation) => {
      const ridden = rideThrough(route, formation);
      // Open road between every two bicycles on every frame. The least is a
      // rider on the inside lane passing the line, 0.11 m; the line's own
      // riders are never under 0.39 m from each other.
      expect(ridden.leastApart).toBeGreaterThan(0.08);
      // The lean a turn in the road has, and never the 23° to 33° of the fold.
      expect(ridden.mostLean).toBeLessThanOrEqual(GROUP_TURN_LEAN_RADIANS + 0.5 * DEGREES);
      expect(ridden.mostLean).toBeGreaterThan(GROUP_TURN_LEAN_RADIANS - 0.5 * DEGREES);
      // Nobody stalls and nobody leaps: the fold drew ten metres of odometer
      // over five of ground, and a rider across it from one frame to the next.
      // An inside lane's circle is 0.7 of the line's and an outside one's 1.3.
      expect(ridden.leastPace).toBeGreaterThan(0.65);
      expect(ridden.mostPace).toBeLessThan(1.35);
      // Every lane turns as the line does, once round its 2.3 m: 0.43 rad a metre.
      expect(ridden.mostTurn).toBeLessThan(1 / GROUP_TURN_RADIUS_METRES + 0.02);
      // Every bar end over the road or over the turning place's level part.
      expect(ridden.offTheTarmac).toBeLessThanOrEqual(0);
      // And the camera stands on the rider and looks the way they go.
      expect(ridden.cameraOff).toBeLessThan(1e-9);
    });
  });

  it.each([
    // The way on is drawn with the turn: no turning place, and road to go round on.
    ['the way on in the frame', [1000, 900, 1500], 0],
    // It is not: the road drawn ends there, in a turning place.
    ['the way on 600 m of riding ahead', [1000, 700, 1500], 1],
  ] as const)('and where the route later rides on past the turn: %s', (_name, marks, places) => {
    const profile = backAndForthRoute(marks);
    const origin = corridorOrigin(profile);
    const turn = routeTurnarounds(profile, origin)[0] as Turnaround;
    const route: TurnedRoute = { profile, origin, turn };
    const formation = FORMATIONS[0] as Formation;
    const frame = frameAt(route, turn.along);
    expect(
      turningPlacesOf(frame).filter((place) => place.junction.along === turn.along),
    ).toHaveLength(places);
    // The road DRAWN is under the arc's furthest place, or the turning place is.
    const far = pastTheTip(turn, 4, 0);
    expect(Number.isFinite(roadHeightAt(frame.corridor, far.x, far.z))).toBe(places === 0);
    const ridden = rideThrough(route, formation);
    expect(ridden.leastApart).toBeGreaterThan(0.08);
    expect(ridden.offTheTarmac).toBeLessThanOrEqual(0);
    expect(ridden.mostLean).toBeLessThanOrEqual(GROUP_TURN_LEAN_RADIANS + 0.5 * DEGREES);
    expect(ridden.mostPace).toBeLessThan(1.35);
  });

  it('at a walking pace the lean is what that pace asks, not the fold’s', () => {
    const route = ROUTES[0]?.[1] as TurnedRoute;
    const speed = 2.5;
    const ridden = rideThrough(route, FORMATIONS[0] as Formation, speed);
    // `tan φ = v²/(g·r)` round the line's own circle: 15.5° at 2.5 m/s.
    const asked = Math.atan((speed * speed) / (9.81 * GROUP_TURN_RADIUS_METRES));
    expect(asked).toBeLessThan(GROUP_TURN_LEAN_RADIANS);
    expect(ridden.mostLean).toBeLessThanOrEqual(asked + 0.5 * DEGREES);
    expect(ridden.mostLean).toBeGreaterThan(asked - 0.5 * DEGREES);
    expect(ridden.leastApart).toBeGreaterThan(0.08);
  });

  it('a rider moved across the road to the turn’s lane faces the way they are moved', () => {
    const route = ROUTES[0]?.[1] as TurnedRoute;
    const { turn } = route;
    const formation = FORMATIONS[0] as Formation;
    // Half way through the move across, 10 m before the route's last straight.
    const at = turn.along - turn.before - GROUP_TURN_EASE_METRES / 2;
    const here = riddenFrame(groupInput(route, at, formation)).markers[0] as RiderMarker;
    const next = riddenFrame(groupInput(route, at + 0.1, formation)).markers[0] as RiderMarker;
    // To the outside of a right-hand turn, which is the left: `−x` is the right of north.
    const moved = Math.atan2(next.x - here.x, next.z - here.z);
    const faced = Math.atan2(here.headingX, here.headingZ);
    expect(moved).toBeGreaterThan(5 * DEGREES);
    expect(Math.abs(faced - moved)).toBeLessThan(1.5 * DEGREES);
  });

  it('riders past the turn are moved with the road where it is drawn along the rider’s pass, but not on the arc', () => {
    const route = ROUTES[0]?.[1] as TurnedRoute;
    const { turn, profile, origin } = route;
    // The rider 20 m before the turn, a bot 12 m past it on the way back: the
    // way back is drawn moved towards the way out there (`terrain.ts`
    // §`towardTheRidersPass`), and the bot is on the road drawn.
    const far: Formation = { name: 'three past the turn', bots: [32, 25, 23.4], lane: 0 };
    const frame = riddenFrame(groupInput(route, turn.along - 20, far));
    const [, past, leaving, round] = frame.markers as [
      RiderMarker,
      RiderMarker,
      RiderMarker,
      RiderMarker,
    ];
    const unmoved = groupTurnPlace(turn, 12, 0, PACE) as GroupTurnPlace;
    const shifted = Math.hypot(past.x - unmoved.x, past.z - unmoved.z);
    expect(shifted).toBeGreaterThan(0.3);
    // Within the 7 m of tarmac the frame draws there, bars and all.
    const centre = frame.corridor.centre;
    let least = Number.POSITIVE_INFINITY;
    for (const point of centre) {
      if (Math.abs(point.along - (turn.along + 12)) > 6) continue;
      least = Math.min(least, Math.hypot(point.x - past.x, point.z - past.z));
    }
    expect(least + RIDER_HALF_WIDTH_METRES).toBeLessThan(ROAD_WIDTH_METRES / 2);
    // The one at the end of the arc is where the arc is: the turning place
    // is never moved, and the road there is drawn 0.29 m aside already.
    const arc = groupTurnPlace(turn, 3.4, 0, PACE) as GroupTurnPlace;
    expect(arc.out).toBe(0);
    // And the move comes in from there with the tangent, not at once: 5 m
    // past the turn the road is drawn 0.62 m aside, the rider under 5 cm.
    const off = groupTurnPlace(turn, 5, 0, PACE) as GroupTurnPlace;
    expect(Math.hypot(leaving.x - off.x, leaving.z - off.z)).toBeLessThan(0.05);
    expect(Math.hypot(round.x - arc.x, round.z - arc.z)).toBeLessThan(1e-9);
    expect(distanceToDrawnRoad(profile, origin, round.x, round.z, 20)).toBeLessThan(6);
  });

  it('only a group ride’s riders: a lap race’s are drawn where its events meet them', () => {
    const route = ROUTES[0]?.[1] as TurnedRoute;
    const formation = FORMATIONS[0] as Formation;
    const at = route.turn.along - 2;
    const group = groupInput(route, at, formation);
    const race: SceneInput = { ...group, groupRide: false };
    const raced = riddenFrame(race).markers;
    const grouped = riddenFrame(group).markers;
    // The rider on the road's own place across the fold, as it was.
    const placed = groupTurnPlace(route.turn, -2, 0, PACE) as GroupTurnPlace;
    expect(
      Math.hypot((grouped[0]?.x ?? 0) - placed.x, (grouped[0]?.z ?? 0) - placed.z),
    ).toBeLessThan(1e-9);
    expect(
      Math.hypot((raced[0]?.x ?? 0) - placed.x, (raced[0]?.z ?? 0) - placed.z),
    ).toBeGreaterThan(1);
  });
});

describe('the arc a group is drawn on — #4796', () => {
  describe.each(ROUTES)('%s', (_name, { turn }) => {
    const hand = turn.hand;
    const half = (GROUP_TURN_RADIUS_METRES * turn.radians) / 2;

    it('leaves the way in and joins the way out with no step and no kink', () => {
      for (const lane of [PULL_OFF, -0.6, 0, 0.6, -PULL_OFF]) {
        let before: GroupTurnPlace | undefined;
        for (let offset = -turn.before; offset <= turn.after; offset += 0.01) {
          const here = groupTurnPlace(turn, offset, lane, PACE) as GroupTurnPlace;
          expect(Math.hypot(here.headingX, here.headingZ)).toBeCloseTo(1, 9);
          if (before !== undefined) {
            const moved = Math.hypot(here.x - before.x, here.z - before.z);
            // A lane's own circle is at most 1.3 times the line's, and at least 0.7 of it.
            expect(moved).toBeLessThan(0.01 * 1.35);
            expect(moved).toBeGreaterThan(0.01 * 0.69);
            // It moves the way it faces.
            const along =
              ((here.x - before.x) * here.headingX + (here.z - before.z) * here.headingZ) / moved;
            expect(along).toBeGreaterThan(0.9999);
          }
          before = here;
        }
      }
    });

    it('goes in on the way in’s heading and comes out on the way out’s', () => {
      const into = groupTurnPlace(turn, -half - 0.5, 0, PACE) as GroupTurnPlace;
      const outOf = groupTurnPlace(turn, half + 0.5, 0, PACE) as GroupTurnPlace;
      expect(Math.hypot(into.headingX - turn.inX, into.headingZ - turn.inZ)).toBeLessThan(1e-9);
      expect(Math.hypot(outOf.headingX - turn.outX, outOf.headingZ - turn.outZ)).toBeLessThan(1e-9);
      // Half way round, it faces across the road, to the turn's side.
      const middle = groupTurnPlace(turn, 0, 0, PACE) as GroupTurnPlace;
      const across = -turn.inZ * middle.headingX + turn.inX * middle.headingZ;
      expect(across * hand).toBeGreaterThan(Math.sin(turn.radians / 2) - 1e-9);
    });

    it('keeps lanes on circles about one centre, closed up and never crossing', () => {
      for (let offset = -half; offset <= half; offset += 0.2) {
        const line = groupTurnPlace(turn, offset, 0, PACE) as GroupTurnPlace;
        const inside = groupTurnPlace(turn, offset, hand * 1.75, PACE) as GroupTurnPlace;
        const outside = groupTurnPlace(turn, offset, -hand * 1.75, PACE) as GroupTurnPlace;
        // Abreast, each `GROUP_TURN_LANE_SHARE` of its lane from the line, along the line's own normal.
        for (const [lane, sign] of [
          [inside, 1],
          [outside, -1],
        ] as const) {
          const across =
            (lane.x - line.x) * -line.headingZ * hand + (lane.z - line.z) * line.headingX * hand;
          expect(across * sign).toBeCloseTo(1.75 * GROUP_TURN_LANE_SHARE, 6);
          expect(
            Math.hypot(lane.headingX - line.headingX, lane.headingZ - line.headingZ),
          ).toBeLessThan(1e-9);
        }
      }
    });

    it('is as long as the odometer it is ridden over: the line keeps its 2.4 m', () => {
      let length = 0;
      let before = groupTurnPlace(turn, -half, 0, PACE) as GroupTurnPlace;
      for (let step = 1; step <= 1_000; step += 1) {
        const here = groupTurnPlace(
          turn,
          -half + (step / 1_000) * 2 * half,
          0,
          PACE,
        ) as GroupTurnPlace;
        length += Math.hypot(here.x - before.x, here.z - before.z);
        before = here;
      }
      expect(length).toBeCloseTo(2 * half, 3);
    });

    it('stays on the road going in and on the turning place going round', () => {
      for (const lane of [PULL_OFF - 0.3, 0, -PULL_OFF + 0.3]) {
        // On the way in, its bars inside the 7 m road about the route's own line.
        const into = groupTurnPlace(turn, -turn.before, lane, PACE) as GroupTurnPlace;
        expect(Math.abs(into.lateral) + RIDER_HALF_WIDTH_METRES).toBeLessThan(
          ROAD_WIDTH_METRES / 2,
        );
        // Round the arc, inside the level part of the turning place.
        for (let offset = -half; offset <= half; offset += 0.1) {
          const here = groupTurnPlace(turn, offset, lane, PACE) as GroupTurnPlace;
          expect(
            Math.hypot(here.x - turn.tipX, here.z - turn.tipZ) + RIDER_HALF_WIDTH_METRES,
          ).toBeLessThan(TURNING_PLACE_FLAT_METRES);
        }
      }
    });

    it('leans into the turn on the arc, and not at all on the straights', () => {
      const round = groupTurnPlace(turn, 0, 0, PACE) as GroupTurnPlace;
      expect(round.lean * hand).toBeCloseTo(GROUP_TURN_LEAN_RADIANS, 9);
      expect(groupTurnPlace(turn, -half - 4.01, 0, PACE)?.lean).toBe(0);
      expect(groupTurnPlace(turn, half + 4.01, 0, PACE)?.lean).toBe(0);
      expect(groupTurnPlace(turn, 0, 0, 0)?.lean).toBe(0);
      // Rolling in over the four metres before the arc, never in one step.
      let before = 0;
      for (let offset = -half - 4; offset <= 0; offset += 0.05) {
        const lean = Math.abs((groupTurnPlace(turn, offset, 0, PACE) as GroupTurnPlace).lean);
        expect(lean - before).toBeLessThan(0.05 * GROUP_TURN_LEAN_RADIANS);
        expect(lean).toBeGreaterThanOrEqual(before - 1e-12);
        before = lean;
      }
    });
  });

  it('is the turn’s to say by degrees: across the road first, then its own place', () => {
    for (const [, { turn }] of ROUTES) {
      const half = (GROUP_TURN_RADIUS_METRES * turn.radians) / 2;
      // Between one step of the grid and two of straight road either side, three in all.
      expect(turn.before).toBeGreaterThan(9.9);
      expect(turn.after).toBeGreaterThan(9.9);
      expect(turn.before + turn.after).toBeCloseTo(30, 0);
      expect(turn.before + GROUP_TURN_EASE_METRES).toBeLessThan(GROUP_TURN_REACH_METRES);
      expect(turn.after + GROUP_TURN_EASE_METRES).toBeLessThan(GROUP_TURN_REACH_METRES);
      for (const [side, straight] of [
        [-1, turn.before],
        [1, turn.after],
      ] as const) {
        const at = (from: number): GroupTurnPlace | undefined =>
          groupTurnPlace(turn, side * from, 0, PACE);
        expect(at(straight + GROUP_TURN_EASE_METRES)).toBeUndefined();
        expect(at(straight + GROUP_TURN_EASE_METRES + 5)).toBeUndefined();
        const far = at(straight + GROUP_TURN_EASE_METRES - 0.01) as GroupTurnPlace;
        expect(far.share).toBeLessThan(1e-6);
        expect(far.placed).toBe(0);
        const part = at(straight + GROUP_TURN_EASE_METRES / 2) as GroupTurnPlace;
        expect(part.share).toBeCloseTo(0.5, 9);
        expect(part.placed).toBe(0);
        const whole = at(straight) as GroupTurnPlace;
        expect(whole.share).toBe(1);
        expect(whole.placed).toBe(1);
        expect(at(straight + GROUP_TURN_ONTO_METRES / 2)?.placed).toBeCloseTo(0.5, 9);
        expect(at(straight + GROUP_TURN_ONTO_METRES)?.placed).toBe(0);
        expect(at(0)?.placed).toBe(1);
        expect(at(half)?.shareRate).toBe(0);
        // Where the straight begins, the turn's place is the route's own
        // there, moved across it to the turn's lane and no way along it.
        const way = side < 0 ? [turn.inX, turn.inZ] : [turn.outX, turn.outZ];
        const along =
          (whole.x - turn.x) * (way[0] as number) + (whole.z - turn.z) * (way[1] as number);
        expect(along).toBeCloseTo(side * straight, 6);
        // And from there to the arc, one pace, a little under the odometer's.
        const nearer = at(straight - 1) as GroupTurnPlace;
        const pace = Math.hypot(nearer.x - whole.x, nearer.z - whole.z);
        expect(pace).toBeGreaterThan(0.85);
        expect(pace).toBeLessThan(1.02);
        // The rate is the share's own slope, which turns the rider into the move.
        for (const from of [straight + 3, straight + 9, straight + 16]) {
          const a = at(from - 1e-4) as GroupTurnPlace;
          const b = at(from + 1e-4) as GroupTurnPlace;
          const here = at(from) as GroupTurnPlace;
          expect(here.shareRate * side).toBeCloseTo((b.share - a.share) / 2e-4, 5);
        }
      }
    }
  });
});
