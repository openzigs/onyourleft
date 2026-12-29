// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * At which level each person is drawn — #5034, held through a ride past a
 * street: nobody changes in one frame, nobody near is drawn by a pattern, and
 * a frame is never over its triangles.
 */

import { describe, expect, it } from 'vitest';

import { CAMERA_BEHIND_METRES } from './camera';
import { PEOPLE_LEVELS, PERSON_MAX_TRIANGLES } from './people-body';
import {
  LEVEL_REACH,
  PEOPLE_ROOM_TRIANGLES,
  PeopleLevels,
  SOLID_METRES,
  presentAt,
  sharesPresent,
  type LevelShares,
  type LevelWanted,
} from './people-levels';
import { REALISTIC_PEOPLE_TRIANGLES } from './realistic-budget';

const ROOM = PEOPLE_ROOM_TRIANGLES;
const FRAME = 1 / 60;
const TRIANGLES = PERSON_MAX_TRIANGLES;

const person = (id: number, metres: number): LevelWanted => ({ id, metres, triangles: TRIANGLES });
const share = ([from, to]: readonly [number, number]): number => to - from;
const all = (shares: LevelShares): number[] => PEOPLE_LEVELS.map((level) => share(shares[level]));
/** What a person's shares cost a frame: a level is submitted whole, however few its pixels. */
const spent = (shares: LevelShares): number =>
  PEOPLE_LEVELS.reduce((sum, level) => sum + (share(shares[level]) > 0 ? TRIANGLES[level] : 0), 0);

/** One ride past `people`, at `speed` metres a second: every frame's distances and shares. */
function* rideBy(
  people: readonly { readonly along: number; readonly aside: number; readonly speed: number }[],
  speed: number,
  seconds: number,
): Generator<{ readonly metres: readonly number[]; readonly shares: readonly LevelShares[] }> {
  const levels = new PeopleLevels();
  for (let tick = 0; tick * FRAME < seconds; tick += 1) {
    const eye = tick * FRAME * speed;
    const seen = people.map(({ along, aside, speed: own }, id) =>
      person(id, Math.hypot(along + own * tick * FRAME - eye, aside)),
    );
    yield { metres: seen.map(({ metres }) => metres), shares: levels.give(seen, ROOM) };
  }
}

/** A street of forty people, some coming and some going. */
const STREET = Array.from({ length: 40 }, (_, at) => ({
  along: 30 + at * 6.5,
  aside: 4 + (at % 4),
  speed: at % 3 === 0 ? 1.4 : at % 3 === 1 ? -1.3 : 0,
}));

describe('at which level a person is drawn — #5034', () => {
  it('has the room the budget says', () => {
    expect(PEOPLE_ROOM_TRIANGLES).toBe(REALISTIC_PEOPLE_TRIANGLES);
  });

  it('draws one person alone near at 10 m, middling at 30 and far at 60', () => {
    for (const [metres, expected] of [
      [10, [1, 0, 0]],
      [30, [0, 1, 0]],
      [60, [0, 0, 1]],
    ] as const) {
      expect(all(new PeopleLevels().give([person(1, metres)], ROOM)[0] as LevelShares)).toEqual(
        expected,
      );
    }
  });

  it('changes nobody in one frame, through a full street at 5 and at 15 metres a second', () => {
    for (const speed of [5, 15]) {
      let before: readonly number[][] | undefined;
      let changing = 0;
      let nearest = 0;
      for (const { shares } of rideBy(STREET, speed, 20)) {
        const now = shares.map(all);
        now.forEach((each, id) =>
          each.forEach((value, level) => {
            const step = Math.abs(value - (before?.[id]?.[level] ?? value));
            // A change is over some metres: at 60 frames a second, no more than a fifth a frame.
            expect(step).toBeLessThan(0.2);
            if (step > 0) changing += 1;
          }),
        );
        nearest = Math.max(nearest, now.filter(([near = 0]) => near === 1).length);
        before = now;
      }
      // Non-vacuity: they changed, and some were drawn near and whole.
      expect(changing).toBeGreaterThan(200);
      expect(nearest).toBeGreaterThan(1);
    }
  });

  it('draws nobody by a pattern within 15 m of the rider, who is 5 m before the eye', () => {
    expect(SOLID_METRES).toBeGreaterThanOrEqual(15 + CAMERA_BEHIND_METRES);
    for (const speed of [3, 15]) {
      let close = 0;
      for (const { metres, shares } of rideBy(STREET, speed, 20)) {
        shares.forEach((each, id) => {
          if ((metres[id] ?? 0) > SOLID_METRES) return;
          close += 1;
          expect(all(each).sort()).toEqual([0, 0, 1]);
        });
      }
      expect(close).toBeGreaterThan(500);
    }
  });

  it('is never over the frame’s triangles, and draws everybody whole all the same', () => {
    let most = 0;
    for (const { shares } of rideBy(STREET, 8, 25)) {
      const triangles = shares.reduce((sum, each) => sum + spent(each), 0);
      expect(triangles).toBeLessThanOrEqual(ROOM);
      most = Math.max(most, triangles);
      for (const each of shares) {
        expect(all(each).reduce((a, b) => a + b, 0)).toBeCloseTo(1, 9);
      }
    }
    // And it uses them: the room is what limits this street.
    expect(most).toBeGreaterThan(0.75 * ROOM);
  });

  it('gives the nearest first what there is room for, where a ride begins in a crowd', () => {
    const crowd = Array.from({ length: 40 }, (_, at) => person(at, 4 + at * 0.13));
    const shares = new PeopleLevels().give(crowd, ROOM);
    expect(shares.reduce((sum, each) => sum + spent(each), 0)).toBeLessThanOrEqual(ROOM);
    const near = shares.map(({ near: each }) => share(each));
    // Nobody is a step up from somebody nearer.
    expect(near).toEqual([...near].sort((a, b) => b - a));
    const least = shares.map((each) => all(each).indexOf(1));
    expect(least).toEqual([...least].sort((a, b) => a - b));
  });

  it('keeps somebody at the level they came by, though the room for a nearer one comes free', () => {
    const levels = new PeopleLevels();
    // Room for one near body and the far ones of both; the second gets none.
    const room = TRIANGLES.near + 2 * TRIANGLES.middle + 2 * TRIANGLES.far;
    expect(all(levels.give([person(1, 6), person(2, 8)], room)[1] as LevelShares)).toEqual([
      0, 1, 0,
    ]);
    // The first has gone, and the second is right beside the rider: as they were.
    const [after] = levels.give([person(2, 7.9)], room);
    expect(all(after as LevelShares)).toEqual([0, 1, 0]);
  });

  it('treats a cut to another place as the ride’s first frame, and nobody stays far beside the rider', () => {
    const levels = new PeopleLevels();
    expect(all(levels.give([person(1, 70)], ROOM)[0] as LevelShares)).toEqual([0, 0, 1]);
    // A tab come back to: the same person, 60 m nearer.
    expect(all(levels.give([person(1, 10)], ROOM)[0] as LevelShares)).toEqual([1, 0, 0]);
  });

  it('lets a level go only past where it was claimed, so nobody flickers at a boundary', () => {
    const levels = new PeopleLevels();
    levels.give([person(1, LEVEL_REACH.near + 3)], ROOM);
    const seen: number[] = [];
    for (let tick = 0; tick < 200; tick += 1) {
      const metres = LEVEL_REACH.near - 1 + 0.6 * Math.sin(tick / 4);
      seen.push(share((levels.give([person(1, metres)], ROOM)[0] as LevelShares).near));
    }
    const steps = seen.slice(1).map((value, at) => Math.abs(value - (seen[at] ?? 0)));
    expect(Math.max(...seen)).toBeGreaterThan(0);
    expect(Math.max(...steps)).toBeLessThan(0.1);
  });
});

describe('a person comes and goes by degrees — #5034', () => {
  it('fades in from the edge of who is drawn, and is whole inside it', () => {
    expect(presentAt(150, 150)).toBe(0);
    expect(presentAt(144, 150)).toBeCloseTo(0.5, 9);
    expect(presentAt(138, 150)).toBe(1);
    // Where the nearest left out is close by, nobody near is thinned out for it.
    expect(presentAt(SOLID_METRES, 21)).toBe(1);
    expect(presentAt(5, 10)).toBe(1);
  });

  it('takes the pixels somebody is not yet in from their level, the farthest first', () => {
    const shares: LevelShares = { near: [0, 0.3], middle: [0.3, 0.6], far: [0.6, 1] };
    expect(sharesPresent(shares, 1)).toEqual(shares);
    expect(sharesPresent(shares, 0.5)).toEqual({
      near: [0, 0.3],
      middle: [0.3, 0.5],
      far: [0.5, 0.5],
    });
    expect(all(sharesPresent(shares, 0))).toEqual([0, 0, 0]);
  });
});
