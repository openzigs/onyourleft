// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Who each person beside the road is, among the others — #5034. The first
 * cases ride a village's street through `sceneFrame`, both its pavements, as a
 * ride does; that the belt draws who is cast here is
 * `realistic-textures.test.ts`' to say.
 */

import { describe, expect, it } from 'vitest';

import { metres, seconds } from '@onyourleft/domain';

import { villageRoute } from '../demo/synthetic-road';
import {
  PEOPLE_BODIES,
  PEOPLE_NEAR_MAX,
  NO_PEOPLE,
  dressedFor,
  personLook,
  whoMay,
  type Person,
} from './people';
import {
  FORESEEN_SECONDS,
  PeopleCast,
  TWICE_ACROSS_METRES,
  TWICE_BESIDE_METRES,
  type CastWanted,
} from './people-cast';
import { SOLID_METRES } from './people-levels';
import { sceneFrame } from './scene';
import { atStartLine } from './simulation';
import { corridorOrigin } from './terrain';

const SUMMER = { autumn: 0, winter: 0 };
const WINTER = { autumn: 1, winter: 1 };

const apart = (a: Person, b: Person): number => Math.hypot(a.x - b.x, a.z - b.z);

/** Somebody standing `z` metres down the right of a road from the eye, but for what is said of them. */
const somebody = (id: number, z: number, extra: Partial<Person> = {}): Person => ({
  id,
  x: 4.4,
  y: 0,
  z,
  yaw: 0,
  gait: 'walk',
  phase: 0,
  pace: 0,
  clock: 0,
  height: 1.7,
  look: personLook(id * 2_654_435_761),
  distance: z,
  side: 1,
  on: 'pavement',
  ...extra,
});
const wanted = (people: readonly Person[], eye = 0): CastWanted[] =>
  people.map((person) => ({ person, metres: Math.abs(person.z - eye) }));
const bodiesOf = (cast: PeopleCast, people: readonly Person[], nature = SUMMER, eye = 0) =>
  cast.give(wanted(people, eye), nature).map((who) => who?.body);
/** People a metre apart, one a body there is on that day and one more, who is left over. */
const oneTooMany = (nature: typeof SUMMER, from: number): Person[] =>
  Array.from({ length: whoMay(personLook(1), nature).length + 1 }, (_, at) =>
    somebody(at + 1, from + at),
  );

describe('nobody is met twice on one street — #5034', () => {
  const profile = villageRoute();
  const origin = corridorOrigin(profile);
  const PACE = 8;

  const EVERY = Array.from(
    { length: Math.ceil(460 / (PACE * 0.4)) },
    (_, at) => 640 + at * PACE * 0.4,
  );

  /** Who is in view at each of `alongs` of the village street, both its pavements: each two fifths of a second. */
  function ride(
    clock: number,
    alongs: readonly number[] = EVERY,
    pace = PACE,
  ): readonly (readonly CastWanted[])[] {
    const start = atStartLine(profile);
    const views: CastWanted[][] = [];
    for (const along of alongs) {
      const { camera, people = NO_PEOPLE } = sceneFrame({
        profile,
        origin,
        state: {
          ...start,
          ride: { ...start.ride, distance: metres(along) },
          elapsed: seconds(clock + along / pace),
          ridden: seconds(clock + along / pace),
        },
        people: PEOPLE_NEAR_MAX,
      });
      views.push(
        [...people.near, ...people.far]
          .filter(
            ({ x, z }) => (x - camera.x) * camera.headingX + (z - camera.z) * camera.headingZ >= 0,
          )
          .map((person) => ({ person, metres: person.distance })),
      );
    }
    return views;
  }

  /** The nearest two of the same person are to each other, on one pavement and on the two. */
  function twice(seen: readonly { readonly person: Person; readonly body: number }[]) {
    const least = { beside: Number.POSITIVE_INFINITY, across: Number.POSITIVE_INFINITY };
    seen.forEach((one, at) => {
      for (const other of seen.slice(0, at)) {
        if (one.body !== other.body) continue;
        const key = one.person.side === other.person.side ? 'beside' : 'across';
        least[key] = Math.min(least[key], apart(one.person, other.person));
      }
    });
    return least;
  }

  // One ride a case, and both seasons on it: the frames are what takes time.
  it.each([0, 100, 333])(
    'has the same person neither on both pavements at once nor twice near each other, from %d s of the ride’s clock',
    (clock) => {
      const views = ride(clock);
      for (const [season, nature] of [
        ['summer', SUMMER],
        ['winter', WINTER],
      ] as const) {
        const nearest = (
          of: (people: readonly CastWanted[]) => readonly (number | undefined)[],
        ) => {
          const least = { beside: Number.POSITIVE_INFINITY, across: Number.POSITIVE_INFINITY };
          const were = new Map<number, number>();
          const sides = new Set<number | undefined>();
          let [drawn, all] = [0, 0];
          for (const people of views) {
            const bodies = of(people);
            const seen = people.flatMap(({ person }, at) => {
              const body = bodies[at];
              return body === undefined ? [] : [{ person, body }];
            });
            const now = twice(seen);
            least.beside = Math.min(least.beside, now.beside);
            least.across = Math.min(least.across, now.across);
            drawn += seen.length;
            all += people.length;
            for (const { person, body } of seen) {
              sides.add(person.side);
              // Whoever they are, they stay.
              expect(were.get(person.id) ?? body).toBe(body);
              were.set(person.id, body);
            }
          }
          return { ...least, share: drawn / all, sides: [...sides].sort() };
        };
        const cast = new PeopleCast();
        const now = nearest((people) => cast.give(people, nature).map((who) => who?.body));
        const alone = nearest((people) =>
          people.map(({ person }) => dressedFor(person.look, nature).body),
        );
        console.log(
          `#5034, ${season}: the same person at the nearest ${now.beside.toFixed(1)} m on one pavement and ` +
            `${now.across.toFixed(1)} m across the street, ${(100 * now.share).toFixed(0)} % of the people drawn; ` +
            `by themselves ${alone.beside.toFixed(1)} m and ${alone.across.toFixed(1)} m`,
        );
        // A street bends and a walk is looked along straight, so a few metres are let go.
        expect(now.beside, season).toBeGreaterThan(0.75 * TWICE_BESIDE_METRES);
        expect(now.across, season).toBeGreaterThan(0.95 * TWICE_ACROSS_METRES);
        expect(now.sides).toEqual([-1, 1]);
        // Most of the street is still there.
        expect(now.share, season).toBeGreaterThan(0.6);
        // THE CONTROL: who each is by themselves is on both pavements and side by side.
        expect(alone.beside, season).toBeLessThan(0.5 * TWICE_BESIDE_METRES);
        expect(alone.across, season).toBeLessThan(12);
      }
    },
  );

  // A frame that is late moves the rider as far as the ride went on for: 5.6 m, 6.4 m and 11.2 m.
  it.each([
    [14, 0.4],
    [8, 0.8],
    [14, 0.8],
  ])(
    'changes nobody in view where a ride at %d m/s stalls for %d s, and stands nobody new near by',
    (pace, stall) => {
      const alongs: number[] = [];
      for (let along = 640, at = 0; along < 940; at += 1) {
        alongs.push(along);
        along += pace * (at % 12 === 11 ? stall : 0.25);
      }
      const views = ride(0, alongs, pace);
      for (const nature of [SUMMER, WINTER]) {
        const cast = new PeopleCast();
        let last = new Map<number, { body: number | undefined; present: number }>();
        let [kept, leftOut] = [0, 0];
        views.forEach((people, frame) => {
          const gone = (alongs[frame] as number) - (alongs[frame - 1] ?? 640);
          const given = cast.give(people, nature);
          const now: typeof last = new Map();
          people.forEach(({ person }, at) => {
            const { body, present } = given[at] ?? { body: undefined, present: 0 };
            now.set(person.id, { body, present });
            const was = last.get(person.id);
            if (was === undefined) return;
            if (was.body === undefined) {
              leftOut += 1;
              // Whoever was not there begins from nothing.
              expect(present, `frame ${String(frame)}`).toBe(0);
              return;
            }
            kept += 1;
            expect(body, `frame ${String(frame)}`).toBe(was.body);
            // And comes no faster than the rider and they do: they walk under 4 m/s.
            expect(present - was.present).toBeLessThanOrEqual((gone + 4 * (gone / pace)) / 12);
            expect(present).toBeGreaterThanOrEqual(was.present);
          });
          last = now;
        });
        expect(kept).toBeGreaterThan(500);
        expect(leftOut).toBeGreaterThan(50);
      }
    },
  );

  it('is cast anew where the ride is somewhere else: further along, and back at its start', () => {
    const views = ride(0, [712, 720, 900, 720]);
    const cast = new PeopleCast();
    views.forEach((people, at) => {
      const given = cast.give(people, SUMMER);
      if (at < 2) return;
      // Nobody is in both views, so nobody is held to who was in the last one.
      const before = new Set((views[at - 1] ?? []).map(({ person }) => person.id));
      expect(people.filter(({ person }) => before.has(person.id))).toEqual([]);
      expect(people.length).toBeGreaterThan(5);
      expect(given).toEqual(new PeopleCast().give(people, SUMMER));
      // And they are there at once: there is nothing for them to fade in from.
      for (const who of given) expect(who?.present ?? 1).toBe(1);
    });
  });
});

describe('who somebody is among the others — #5034', () => {
  it('is who they are by themselves where nobody else is, and dressed for the day', () => {
    for (let id = 1; id < 60; id += 1) {
      for (const nature of [SUMMER, WINTER]) {
        const person = somebody(id, 40);
        const [body] = bodiesOf(new PeopleCast(), [person], nature);
        expect(body).toBe(dressedFor(person.look, nature).body);
        expect(PEOPLE_BODIES[body ?? -1]?.wears).toContain(nature === SUMMER ? 'light' : 'cool');
      }
    }
  });

  it('leaves out whoever there is nobody left for, the furthest of them, and nobody else', () => {
    for (const nature of [SUMMER, WINTER]) {
      const people = oneTooMany(nature, 40);
      const bodies = bodiesOf(new PeopleCast(), [...people].reverse(), nature).reverse();
      expect(bodies.at(-1)).toBeUndefined();
      const rest = bodies.slice(0, -1);
      expect(rest).not.toContain(undefined);
      expect(new Set(rest).size).toBe(rest.length);
    }
  });

  it('counts the other pavement from further off than their own', () => {
    const near = oneTooMany(SUMMER, 40).slice(0, -1);
    const at = 40 + near.length + (TWICE_BESIDE_METRES + TWICE_ACROSS_METRES) / 2;
    const [beside] = bodiesOf(new PeopleCast(), [...near, somebody(99, at)]).slice(-1);
    expect(beside).toBeDefined();
    const other = somebody(99, at, { side: -1, x: -4.4 });
    expect(bodiesOf(new PeopleCast(), [...near, other]).at(-1)).toBeUndefined();
  });

  it('looks along where both are walking, and to where they turn', () => {
    const near = oneTooMany(SUMMER, 40).slice(0, -1);
    const start = 40 + near.length + TWICE_BESIDE_METRES + 10;
    const walker = (extra: Partial<Person>) =>
      bodiesOf(new PeopleCast(), [...near, somebody(99, start, { pace: 1.4, ...extra })]).at(-1);
    expect(walker({ yaw: 0 })).toBeDefined();
    expect(walker({ yaw: Math.PI })).toBeUndefined();
    // Turning back before they are near, and turning toward them.
    expect(walker({ yaw: Math.PI, turnsIn: 4 })).toBeDefined();
    expect(walker({ yaw: 0, turnsIn: 0 })).toBeUndefined();
    expect(1.4 * FORESEEN_SECONDS).toBeGreaterThan(10);
  });

  it('fades somebody in late, once there is somebody for them to be, and whole before they are near', () => {
    const cast = new PeopleCast();
    const people = oneTooMany(SUMMER, 60);
    const last = people.at(-1) as Person;
    expect(bodiesOf(cast, people).at(-1)).toBeUndefined();
    // The others are gone by, and they alone are left.
    const shares: number[] = [];
    for (let eye = 1; last.z - eye > SOLID_METRES; eye += 1) {
      const [who] = cast.give(wanted([last], eye), SUMMER);
      shares.push(who?.present ?? Number.NaN);
    }
    expect(shares[0]).toBe(0);
    expect(shares.at(-1)).toBe(1);
    shares.slice(1).forEach((share, at) => {
      expect(share - (shares[at] ?? 0)).toBeGreaterThanOrEqual(0);
      expect(share - (shares[at] ?? 0)).toBeLessThan(0.1);
    });
    // First seen, somebody is there at once: the edge of who is drawn is what fades them in.
    expect(new PeopleCast().give(wanted([last]), SUMMER)[0]?.present).toBe(1);
  });

  it('keeps as much of somebody let in late as there has been, though they walk away', () => {
    const people = oneTooMany(SUMMER, 60);
    const last = people.at(-1) as Person;
    for (const [nearest, there] of [
      [40, 1],
      [last.z - 6, 0.5],
    ] as const) {
      const cast = new PeopleCast();
      bodiesOf(cast, people);
      const share = (z: number) =>
        cast.give(wanted([{ ...last, z }]), SUMMER)[0]?.present ?? Number.NaN;
      expect(share(last.z)).toBe(0);
      expect(share(nearest)).toBe(there);
      // The rider has stopped, and they walk off, past where they were let in.
      for (let z = nearest; z < last.z + 20; z += 2) expect(share(z), String(z)).toBe(there);
      // And on, once they are nearer than they had been.
      expect(share(SOLID_METRES)).toBe(1);
    }
  });

  it('does not begin to draw somebody the rider is already beside', () => {
    const cast = new PeopleCast();
    const people = oneTooMany(SUMMER, SOLID_METRES);
    const last = people.at(-1) as Person;
    expect(bodiesOf(cast, people).at(-1)).toBeUndefined();
    expect(bodiesOf(cast, [last], SUMMER, 1)).toEqual([undefined]);
    // Nor where one frame has taken the rider from far off to beside them.
    const stalled = new PeopleCast();
    const off = oneTooMany(SUMMER, 60);
    expect(bodiesOf(stalled, off).at(-1)).toBeUndefined();
    expect(bodiesOf(stalled, [off.at(-1) as Person], SUMMER, 40)).toEqual([undefined]);
  });

  it('is somebody else on another kind of day, at once', () => {
    const cast = new PeopleCast();
    const person = somebody(5, 9);
    for (const nature of [SUMMER, WINTER, SUMMER]) {
      expect(cast.give(wanted([person]), nature)).toEqual([
        { body: dressedFor(person.look, nature).body, present: 1 },
      ]);
    }
  });

  it('leaves out no runner and nobody of a crowd, and stands a crowd’s doubles as far apart as they go', () => {
    const runners = [1, 2, 3].map((id) =>
      somebody(id, 40 + id, { gait: 'run', look: personLook(id, 0.3, 'runs') }),
    );
    expect(bodiesOf(new PeopleCast(), runners, WINTER)).not.toContain(undefined);
    const crowd = Array.from({ length: 24 }, (_, at) =>
      somebody(at + 1, 40 + at * 0.7, { on: 'spectator' }),
    );
    const bodies = bodiesOf(new PeopleCast(), crowd);
    expect(bodies).not.toContain(undefined);
    bodies.forEach((body, at) => {
      const next = bodies.indexOf(body, at + 1);
      if (next > 0) expect(next - at).toBeGreaterThanOrEqual(4);
    });
    // And somebody walking by a crowd is not kept off the street by it.
    expect(bodiesOf(new PeopleCast(), [...crowd, somebody(99, 45)]).at(-1)).toBeDefined();
  });
});
