// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Where a route turns back at one point — #4796, `turnarounds.ts`.
 *
 * Every route here is arithmetic (`route-fixtures-testing.ts`): a straight
 * line out, a turn at one point, a straight line back. None is a real place.
 */

import { describe, expect, it } from 'vitest';

import {
  backAndForthRoute,
  cornerRoute,
  crossedBeyondRoute,
  hairpinRoute,
  headedReversalRoute,
  levelHairpinRoute,
  lollipopRoute,
  northRoute,
  outAndBackRoute,
  reversalRoute,
  REVERSAL_AT_METRES,
} from './route-fixtures-testing';
import { anchorScenery } from './scenery-anchor';
import { corridorOrigin, drawnRoadPosition, ROAD_WIDTH_METRES } from './terrain';
import {
  distanceToRoadBeyond,
  GOES_ON_WITHIN_METRES,
  pastATurnaround,
  roadEndTurns,
  routeTurnarounds,
  turnaroundNear,
  turningPlaceTurns,
  type Turnaround,
} from './turnarounds';
import { TURNING_PLACE_FLAT_METRES } from './turning-place';

const DEGREES = Math.PI / 180;

function onlyTurn(profile: Parameters<typeof routeTurnarounds>[0]): Turnaround {
  const turns = routeTurnarounds(profile, corridorOrigin(profile));
  expect(turns).toHaveLength(1);
  return turns[0] as Turnaround;
}

describe('a route that turns back at one point has one turnaround — #4796', () => {
  it.each([
    [151, 'right'],
    [160, 'right'],
    [172, 'right'],
    [172, 'left'],
    [179, 'left'],
    [180, 'right'],
  ] as const)('a turn of %i° to the %s, on a sample of the grid', (degrees, hand) => {
    const turn = onlyTurn(reversalRoute(degrees, hand));
    // The turning point itself: due north of the start, in local metres.
    expect(Math.hypot(turn.x, turn.z - REVERSAL_AT_METRES)).toBeLessThan(0.01);
    expect(turn.radians / DEGREES).toBeCloseTo(degrees, 3);
    expect(Math.hypot(turn.inX, turn.inZ - 1)).toBeLessThan(1e-6);
    if (degrees < 180) expect(turn.hand).toBe(hand === 'right' ? 1 : -1);
    // `x` is WEST (`terrain.ts` §`localGroundPosition`): a turn to the right of north leaves to the east.
    const across = Math.sin(degrees * DEGREES) * (hand === 'right' ? -1 : 1);
    expect(turn.outX).toBeCloseTo(across, 5);
    expect(turn.outZ).toBeCloseTo(Math.cos(degrees * DEGREES), 5);
  });

  it.each([1, 2.5, 5, 7.5, 9])(
    'a turn %f m into a step of the grid is found where it is, not at a sample',
    (into) => {
      // 1 600 m in all, so the grid's samples are every 10 m of it, and the
      // turn is `into` metres past the hundredth.
      const out = REVERSAL_AT_METRES + into;
      const profile = headedReversalRoute({ bearing: 0, out, back: 600 - into });
      const turn = onlyTurn(profile);
      expect(Math.hypot(turn.x, turn.z - out)).toBeLessThan(0.05);
      expect(turn.radians / DEGREES).toBeCloseTo(172, 1);
      // Its odometer is the route's own length to the turn, not a sample's.
      const step: number = profile.resolution;
      expect(turn.along / step).toBeCloseTo(100 + into / 10, 2);
    },
  );

  it('the tip is where the drawn road gets furthest along the way in', () => {
    const profile = reversalRoute(172);
    const origin = corridorOrigin(profile);
    const turn = onlyTurn(profile);
    const tip = drawnRoadPosition(profile, origin, turn.along);
    expect(turn.tipX).toBe(tip.x);
    expect(turn.tipZ).toBe(tip.z);
    // Some metres short of the turning point, and nothing drawn beyond it.
    expect(turn.z - turn.tipZ).toBeGreaterThan(4);
    expect(turn.z - turn.tipZ).toBeLessThan(6);
    for (let along = turn.along - 15; along <= turn.along + 15; along += 0.25) {
      const here = drawnRoadPosition(profile, origin, along);
      const ahead = (here.x - turn.tipX) * turn.inX + (here.z - turn.tipZ) * turn.inZ;
      expect(ahead).toBeLessThan(1e-3);
    }
  });

  it('on a slanting heading, and more than 20 km from the origin', () => {
    const slanted = onlyTurn(headedReversalRoute({ bearing: 33, out: 800 }));
    // `x` is west: 800 m on a bearing of 33° is 436 m east and 671 m north.
    expect(slanted.x).toBeCloseTo(-800 * Math.sin(33 * DEGREES), 1);
    expect(slanted.z).toBeCloseTo(800 * Math.cos(33 * DEGREES), 1);
    expect(slanted.inX).toBeCloseTo(-Math.sin(33 * DEGREES), 4);
    expect(slanted.inZ).toBeCloseTo(Math.cos(33 * DEGREES), 4);
    expect(slanted.radians / DEGREES).toBeCloseTo(172, 2);

    const far = onlyTurn(headedReversalRoute({ bearing: 63, out: 21_003, back: 600 }));
    expect(Math.hypot(far.x, far.z)).toBeGreaterThan(20_000);
    expect(far.x).toBeCloseTo(-21_003 * Math.sin(63 * DEGREES), 1);
    expect(far.z).toBeCloseTo(21_003 * Math.cos(63 * DEGREES), 1);
    expect(far.radians / DEGREES).toBeCloseTo(172, 1);
    expect(far.hand).toBe(1);
  });

  it('an out-and-back ridden as laps turns back at its start too', () => {
    const laps = headedReversalRoute({ bearing: 20, out: 500, degrees: 180, loop: true });
    const origin = corridorOrigin(laps);
    const turns = routeTurnarounds(laps, origin);
    expect(turns).toHaveLength(2);
    const [start, end] = turns as [Turnaround, Turnaround];
    // The lap's joint, at the start line, and the far end half a lap on.
    const lap: number = laps.totalDistance;
    expect(Math.min(start.along, lap - start.along)).toBeLessThan(0.01);
    expect(Math.hypot(start.x, start.z)).toBeLessThan(0.05);
    expect(end.along).toBeCloseTo(lap / 2, 1);
    // It arrives at its start the way it left its far end.
    expect(start.inX).toBeCloseTo(end.outX, 4);
    expect(start.inZ).toBeCloseTo(end.outZ, 4);
  });
});

describe('a bend is not a turnaround — #4796', () => {
  it.each([
    ['a straight road', northRoute(2_000, () => 30)],
    ['a corner of 90°', cornerRoute(12)],
    ['a hairpin 8 m in radius', hairpinRoute(8)],
    ['a hairpin 6 m in radius', levelHairpinRoute(6, 400)],
    ['a hairpin 20 m in radius', hairpinRoute(20)],
    ['a lollipop, whose way back joins its way out', lollipopRoute()],
  ] as const)('%s has none', (_name, profile) => {
    expect(routeTurnarounds(profile, corridorOrigin(profile))).toHaveLength(0);
  });

  it('an out-and-back along a winding road has the one, at its far end', () => {
    const profile = outAndBackRoute();
    const turn = onlyTurn(profile);
    expect(turn.along).toBeCloseTo((profile.totalDistance as number) / 2, 0);
    expect(turn.radians / DEGREES).toBeGreaterThan(179);
  });

  it('the same turns for the same route, found once', () => {
    const profile = reversalRoute(172);
    // A new origin object each time, which is what a ride hands over every frame.
    expect(corridorOrigin(profile)).not.toBe(corridorOrigin(profile));
    const turns = routeTurnarounds(profile, corridorOrigin(profile));
    expect(routeTurnarounds(profile, corridorOrigin(profile))).toBe(turns);
    // And read again in another frame, whose local metres are other metres.
    const higher = { ...corridorOrigin(profile), latitude: profile.positions[5]?.latitude ?? 0 };
    const [there] = routeTurnarounds(profile, higher);
    expect((turns[0]?.z ?? 0) - (there?.z ?? 0)).toBeCloseTo(50, 0);
  });
});

describe('which turnarounds are the end of a road — #4796', () => {
  it('a route ride’s are, and an open-world view’s are not', () => {
    const route = reversalRoute(172);
    expect(turningPlaceTurns(route, corridorOrigin(route))).toHaveLength(1);
    // The same road as a view of an open-world ride, which turns round where
    // the rider pressed, in the middle of a street drawn on both ways.
    const view = reversalRoute(172);
    anchorScenery(view, { seed: 7, origin: 0 });
    expect(routeTurnarounds(view, corridorOrigin(view))).toHaveLength(1);
    expect(turningPlaceTurns(view, corridorOrigin(view))).toHaveLength(0);
  });
});

describe('a turnaround the route itself rides on past is no end of the road — #4796', () => {
  /** Which of a route's turning points, metres up its road, are an end of it. */
  const endsOf = (marks: readonly number[], bearing: number): readonly number[] => {
    const profile = backAndForthRoute(marks, bearing);
    const origin = corridorOrigin(profile);
    expect(turningPlaceTurns(profile, origin)).toHaveLength(marks.length - 1);
    return roadEndTurns(profile, origin).map((turn) => Math.round(Math.hypot(turn.x, turn.z)));
  };

  it.each([0, 33])('on a bearing of %i°', (bearing) => {
    // Back for something, then on: neither turn is an end.
    expect(endsOf([1000, 700, 1500], bearing)).toEqual([]);
    // Hill repeats: the furthest only, whichever repeat it is on.
    expect(endsOf([1000, 600, 1030, 600], bearing)).toEqual([1030]);
    expect(endsOf([1030, 600, 1000, 600], bearing)).toEqual([1030]);
    // A recording that steps back.
    expect(endsOf([500, 480, 1500], bearing)).toEqual([]);
    // Four metres further on the second repeat is still further.
    expect(endsOf([1000, 600, 1004, 600], bearing)).toEqual([1004]);
    // The same place twice is an end on both.
    expect(endsOf([1000, 600, 1000, 600], bearing)).toEqual([1000, 1000]);
  });

  it('a road across the end is, where it touches the turning place, and not further off', () => {
    for (const [beyond, isEnd] of [
      [8, 0],
      [9, 1],
      [14, 1],
    ] as const) {
      const profile = crossedBeyondRoute(beyond);
      expect(roadEndTurns(profile, corridorOrigin(profile)), String(beyond)).toHaveLength(isEnd);
    }
    // Its edge on the level part's, whatever either is made.
    expect(GOES_ON_WITHIN_METRES).toBe(TURNING_PLACE_FLAT_METRES + ROAD_WIDTH_METRES / 2);
  });

  it('how far a place is from the road that goes on, and that the fold is not it', () => {
    const [onward] = turningPlaceTurns(
      backAndForthRoute([1000, 700, 1500]),
      corridorOrigin(backAndForthRoute([1000, 700, 1500])),
    ) as [Turnaround];
    expect(distanceToRoadBeyond(onward, 6, onward.tipZ + 10)).toBeCloseTo(6, 2);
    const profile = reversalRoute(172);
    const end = onlyTurn(profile);
    expect(end.beyond).toHaveLength(0);
    expect(distanceToRoadBeyond(end, end.tipX, end.tipZ + 10)).toBe(Number.POSITIVE_INFINITY);
    // Kept, as the turns are.
    expect(roadEndTurns(profile, corridorOrigin(profile))).toBe(
      roadEndTurns(profile, corridorOrigin(profile)),
    );
  });
});

describe('what is near a turnaround — #4796', () => {
  const profile = reversalRoute(172);
  const turns = routeTurnarounds(profile, corridorOrigin(profile));
  const turn = turns[0] as Turnaround;

  it('an odometer within reach of one, and how far past it', () => {
    expect(turnaroundNear(profile, turns, turn.along - 12, 30)?.offset).toBeCloseTo(-12, 9);
    expect(turnaroundNear(profile, turns, turn.along + 29.9, 30)?.turn).toBe(turn);
    expect(turnaroundNear(profile, turns, turn.along + 30.1, 30)).toBeUndefined();
    expect(turnaroundNear(profile, turns, turn.along - 30.1, 30)).toBeUndefined();
    expect(turnaroundNear(profile, [], turn.along, 30)).toBeUndefined();
  });

  it('on a lap, an odometer on any lap of it', () => {
    const laps = headedReversalRoute({ bearing: 20, out: 500, degrees: 180, loop: true });
    const both = routeTurnarounds(laps, corridorOrigin(laps));
    const lap: number = laps.totalDistance;
    const end = both[1] as Turnaround;
    const start = both[0] as Turnaround;
    const third = turnaroundNear(laps, both, end.along + 2 * lap + 4, 30);
    expect(third?.turn).toBe(end);
    expect(third?.offset).toBeCloseTo(4, 6);
    // Coming up to the start line at the end of a lap: before the turn there.
    const home = turnaroundNear(laps, both, lap - 6, 30);
    expect(home?.turn).toBe(start);
    expect(home?.offset).toBeCloseTo(-6, 1);
  });

  it('a place past the end of the road, and none beside it or far beyond it', () => {
    const at = (ahead: number, across: number): Turnaround | undefined =>
      pastATurnaround(
        turns,
        turn.tipX + turn.inX * ahead - turn.inZ * across,
        turn.tipZ + turn.inZ * ahead + turn.inX * across,
        12,
      );
    expect(at(0, 0)).toBe(turn);
    expect(at(6, 3)).toBe(turn);
    expect(at(6, -3)).toBe(turn);
    expect(at(11.9, 0)).toBe(turn);
    // Short of the end: the road's own side, where a street meets it as anywhere.
    expect(at(-0.1, 0)).toBeUndefined();
    expect(at(-5, 3.5)).toBeUndefined();
    expect(at(12.1, 0)).toBeUndefined();
    expect(at(9, 9)).toBeUndefined();
  });
});
