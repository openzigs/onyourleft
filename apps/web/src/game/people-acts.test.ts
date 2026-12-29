// SPDX-License-Identifier: AGPL-3.0-or-later

/** What people who stand and sit do as the rider comes by — #5035: `people-acts.ts`. */

import { describe, expect, it } from 'vitest';

import { northRoute } from './route-fixtures-testing';
import { GREETINGS, type Motion } from './gait';
import type { Person } from './people';
import {
  GREET_SECONDS,
  LOOK_MOST,
  PeopleActs,
  WATCH_METRES,
  WATCH_SHARE,
  lookAbout,
  type Act,
} from './people-acts';
import { benchSitters, stillPeopleAt } from './still-people';
import { streetsAt } from './streets';
import { corridorOrigin } from './terrain';

const FRAME = 1 / 30;

/** Somebody at the origin, facing `+z`, `distance` metres from a rider. */
function somebody(id: number, gait: Motion, clock: number, distance = 20): Person {
  return {
    id,
    x: 0,
    y: 0,
    z: 0,
    yaw: 0,
    gait,
    phase: 0.25,
    pace: gait === 'walk' ? 1.4 : 0,
    clock,
    height: 1.7,
    look: { build: 'f', pick: 0.5, out: 'about', hat: 0, scarf: 0, hardy: 0 },
    distance,
    on: 'spectator',
  };
}

const AHEAD = { x: 0, z: 20 };
const one = (acts: PeopleActs, person: Person, rider = AHEAD, steady = false): Act =>
  acts.give([person], rider, steady)[0] as Act;

/** Those of the first ids who do not watch the rider, or do. */
function idWhoWatches(watches: boolean): number {
  for (let id = 1; id < 200; id += 1) {
    const act = one(new PeopleActs(), somebody(id, 'stand', 0), { x: 14, z: 14 });
    if (Math.abs(act.gaze - Math.PI / 4) < 1e-9 === watches) return id;
  }
  throw new Error('nobody');
}

describe('who is remembered as whom — #5035', () => {
  it('keeps two bench sitters apart whose street is cut in two, each looking as they would alone', () => {
    const route = northRoute(6_000, () => 20);
    const origin = corridorOrigin(route);
    let twins = 0;
    for (let seed = 0; seed < 12; seed += 1) {
      const [village] = streetsAt(route, origin, seed, 0, route.totalDistance);
      if (village === undefined) continue;
      const cut = [(village.from + village.to) / 2];
      const pieces = streetsAt(
        route,
        origin,
        seed,
        village.from,
        village.to,
        undefined,
        undefined,
        undefined,
        undefined,
        cut,
      );
      const spots = benchSitters(pieces);
      twins += spots.length - new Set(spots.map(({ hash }) => hash)).size;
      const middle = { x: 0, z: spots.reduce((sum, { z }) => sum + z / spots.length, 0) };
      const [together, alone] = [new PeopleActs(), spots.map(() => new PeopleActs())];
      for (let clock = 100; clock < 102; clock += FRAME) {
        const seen = spots.flatMap((spot) =>
          stillPeopleAt([[spot]], { ...middle, seconds: clock }),
        );
        expect(seen.length).toBe(spots.length);
        // The rider goes by them, so each turns another way.
        const rider = { x: 0, z: middle.z + 8 * (clock - 101) };
        const own = seen.map((person, at) => one(alone[at] as PeopleActs, person, rider));
        expect(together.give(seen, rider, false)).toEqual(own);
      }
    }
    // THE CONTROL: some of them are seeded alike.
    expect(twins).toBeGreaterThan(0);
  });
});

describe('a greeting is gone into and come out of — #5035', () => {
  it('raises the arms over a second of the ride’s clock, and lets them down again', () => {
    for (const greeting of GREETINGS) {
      const acts = new PeopleActs();
      let clock = 100;
      expect(one(acts, somebody(5, 'stand', clock)).greet).toBe(0);
      let last = 0;
      let frames = 0;
      while (last < 1) {
        clock += FRAME;
        frames += 1;
        const act = one(acts, somebody(5, greeting, clock));
        expect(act.gait).toBe(greeting);
        expect(act.greet).toBeGreaterThan(last);
        expect(act.greet - last).toBeLessThanOrEqual(FRAME / GREET_SECONDS + 1e-9);
        last = act.greet;
      }
      expect(frames * FRAME).toBeCloseTo(GREET_SECONDS, 1);
      // The rider has gone by: the same greeting, let down, and then the idle.
      clock += FRAME;
      const down = one(acts, somebody(5, 'stand', clock));
      expect(down.gait).toBe(greeting);
      expect(down.greet).toBeCloseTo(1 - FRAME / GREET_SECONDS, 9);
      for (let at = 0; at < 60; at += 1) {
        clock += FRAME;
        last = one(acts, somebody(5, 'stand', clock)).greet;
      }
      expect(last).toBe(0);
      expect(one(acts, somebody(5, 'stand', clock)).gait).toBe('stand');
    }
  });

  it('lets one greeting down before another is begun, and holds them all while the ride is held', () => {
    const acts = new PeopleActs();
    one(acts, somebody(5, 'wave', 10));
    const turned = one(acts, somebody(5, 'cheer', 10.3));
    expect(turned.gait).toBe('wave');
    expect(turned.greet).toBeCloseTo(1 - 0.3 / GREET_SECONDS, 9);
    // The clock stands: so do they.
    expect(one(acts, somebody(5, 'cheer', 10.3))).toEqual(turned);
    one(acts, somebody(5, 'cheer', 11.2));
    const next = one(acts, somebody(5, 'cheer', 11.3));
    expect(next.gait).toBe('cheer');
    expect(next.greet).toBeLessThan(0.2);
  });

  it('is wholly what it is at first sight and after a cut in the ride’s clock', () => {
    const acts = new PeopleActs();
    expect(one(acts, somebody(5, 'clap', 10)).greet).toBe(1);
    one(acts, somebody(6, 'stand', 10));
    expect(one(acts, somebody(6, 'clap', 60)).greet).toBe(1);
    expect(one(acts, somebody(6, 'stand', 12)).greet).toBe(0);
    // Nor is one greeting let down for another, a minute on.
    one(acts, somebody(7, 'wave', 10));
    expect(one(acts, somebody(7, 'cheer', 70))).toMatchObject({ gait: 'cheer', greet: 1 });
  });

  it('claps no two of them in step, for a minute', () => {
    const acts = new PeopleActs();
    const ids = [1, 2, 3, 4];
    let together = 0;
    let frames = 0;
    for (let clock = 0; clock < 60; clock += FRAME) {
      const phases = acts
        .give(
          ids.map((id) => somebody(id, 'clap', clock)),
          AHEAD,
          false,
        )
        .map(({ phase }) => phase);
      const apart = phases.map((phase) => {
        const gap = Math.abs(phase - (phases[0] as number));
        return Math.min(gap, 1 - gap);
      });
      frames += 1;
      if (Math.max(...apart) < 0.05) together += 1;
    }
    expect(together / frames).toBeLessThan(0.02);
    // Not at the ride's first second either, before their paces have parted them.
    const first = ids.map((id) => one(new PeopleActs(), somebody(id, 'clap', 0)).phase);
    expect(new Set(first).size).toBe(ids.length);
    // And each at a pace of their own, so that two who meet part again.
    const pace = ids.map((id) => {
      const [a, b] = [0, 0.1].map((clock) => one(new PeopleActs(), somebody(id, 'clap', clock)));
      return ((((b as Act).phase - (a as Act).phase) % 1) + 1) % 1;
    });
    expect(new Set(pace.map((each) => each.toFixed(4))).size).toBe(ids.length);
  });
});

describe('where they look — #5035', () => {
  it('follows the rider by, no further round than a neck goes and no faster than one turns', () => {
    const id = idWhoWatches(true);
    const acts = new PeopleActs();
    let last: number | undefined;
    let [least, most] = [0, 0];
    // A rider on a road 5 m in front of them, from 30 m to one side to 30 m to the other at 40 km/h.
    for (let clock = 0; clock < 60 / 11; clock += FRAME) {
      const rider = { x: 30 - 11 * clock, z: 5 };
      const { gaze } = one(acts, somebody(id, 'stand', clock, Math.hypot(rider.x, rider.z)), rider);
      if (last !== undefined) expect(Math.abs(gaze - last)).toBeLessThanOrEqual(2.2 * FRAME + 1e-9);
      expect(Math.abs(gaze)).toBeLessThanOrEqual(LOOK_MOST + 1e-9);
      last = gaze;
      [least, most] = [Math.min(least, gaze), Math.max(most, gaze)];
    }
    expect(most).toBeGreaterThan(1);
    expect(least).toBeLessThan(-1);
  });

  it('turns to a rider who comes near no faster than a neck does, from wherever they were looking', () => {
    const id = idWhoWatches(true);
    const acts = new PeopleActs();
    const rider = { x: 20, z: 1 };
    let last = one(acts, somebody(id, 'stand', 5, WATCH_METRES + 1), rider).gaze;
    let frames = 0;
    for (let clock = 5 + FRAME; clock < 8; clock += FRAME) {
      const { gaze } = one(acts, somebody(id, 'stand', clock, 20), rider);
      expect(Math.abs(gaze - last)).toBeLessThanOrEqual(2.2 * FRAME + 1e-9);
      if (gaze < LOOK_MOST * 0.9) frames += 1;
      last = gaze;
    }
    expect(last).toBeCloseTo(LOOK_MOST, 2);
    expect(frames * FRAME).toBeGreaterThan(0.3);
  });

  it('looks at nobody behind them or too far off, and not everybody watches', () => {
    const id = idWhoWatches(true);
    const about = lookAbout(id, 7);
    const from = (rider: { x: number; z: number }, distance: number): number =>
      one(new PeopleActs(), somebody(id, 'stand', 7, distance), rider).gaze;
    expect(from({ x: 14, z: 14 }, 20)).toBeCloseTo(Math.PI / 4, 9);
    expect(from({ x: 3, z: -20 }, 20)).toBe(about);
    expect(from({ x: 14, z: 14 }, WATCH_METRES + 1)).toBe(about);
    let watching = 0;
    for (let each = 0; each < 400; each += 1) {
      const { gaze } = one(new PeopleActs(), somebody(each * 7919, 'sit', 0), { x: 14, z: 14 });
      if (Math.abs(gaze - Math.PI / 4) < 1e-9) watching += 1;
    }
    expect(watching / 400).toBeGreaterThan(WATCH_SHARE - 0.08);
    expect(watching / 400).toBeLessThan(WATCH_SHARE + 0.08);
    // Whoever greets the rider looks at them.
    const other = idWhoWatches(false);
    expect(one(new PeopleActs(), somebody(other, 'wave', 0), { x: 14, z: 14 }).gaze).toBeCloseTo(
      Math.PI / 4,
      9,
    );
  });

  it('looks about of their own accord, for seconds at a time, no two of them alike', () => {
    const looks = (id: number): number[] =>
      Array.from({ length: 120 }, (_, second) => lookAbout(id, second));
    const changes = (id: number): number[] =>
      looks(id).flatMap((look, at, all) => (at > 0 && look !== all[at - 1] ? [at] : []));
    for (const id of [3, 4, 5]) {
      expect(changes(id).length).toBeGreaterThan(5);
      expect(changes(id).length).toBeLessThan(30);
      expect(Math.max(...looks(id).map(Math.abs))).toBeLessThan(0.6);
      expect(looks(id)).toContain(0);
    }
    expect(changes(3)).not.toEqual(changes(4));
  });
});

describe('who is left alone — #5035', () => {
  it('greets nobody and turns no head for a rider who asked for reduced motion', () => {
    const acts = new PeopleActs();
    for (let clock = 0; clock < 20; clock += 0.5) {
      for (const [id, gait] of [
        [5, 'clap'],
        [6, 'wave'],
        [7, 'stand'],
        [8, 'sit'],
      ] as const) {
        const act = one(acts, somebody(id, gait, clock), { x: 14, z: 14 }, true);
        expect(act).toEqual({
          gait: gait === 'sit' ? 'sit' : 'stand',
          phase: 0.25,
          greet: 0,
          gaze: 0,
        });
      }
    }
  });

  it('leaves whoever walks or runs as they were', () => {
    for (const gait of ['walk', 'run'] as const)
      expect(one(new PeopleActs(), somebody(5, gait, 3))).toEqual({
        gait,
        phase: 0.25,
        greet: 0,
        gaze: 0,
      });
  });
});
