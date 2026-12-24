// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The town in the distance — #4643: `skyline.ts`, read back off the numbers
 * the GPU is handed, against the plans of the ride's own buildings.
 */

import { describe, expect, it } from 'vitest';

import { FOOTPRINT_VERTEX_FLOATS, footprintPlans } from './footprint-buildings';
import { glslFunction } from './glsl-testing';
import { landClassMask } from './land-class';
import { mappedBuildingsOf, type MappedBuildings } from './mapped-buildings';
import { REALISTIC_SKYLINE_TRIANGLES, REALISTIC_TRIANGLES } from './realistic-budget';
import {
  SKYLINE_COVER_GLSL,
  SKYLINE_FURTHEST_METRES,
  SKYLINE_HANDOVER_METRES,
  SKYLINE_LEAVES_METRES,
  SKYLINE_REACH_METRES,
  SKYLINE_REACH_PACE,
  SKYLINE_ROLES,
  SKYLINE_STRIDE_METRES,
  SkylineShapes,
  skylineCover,
  skylineLimits,
  skylineTallness,
  skylineTriangles,
} from './skyline';
import { drawnRoadPosition } from './terrain';
import { skylineFixture } from './testing/urban-fixtures';

const city = skylineFixture();
const { plans } = footprintPlans(
  city.corridor,
  landClassMask(city.corridor),
  city.profile,
  city.origin,
);
const buildings = mappedBuildingsOf(plans);
const at = (along: number): { readonly x: number; readonly z: number } =>
  drawnRoadPosition(city.profile, city.origin, along);

const NONE: ReadonlySet<number> = new Set();
const paint = (): readonly [number, number, number] => [1, 1, 1];

function chosen(
  along: number,
  of: MappedBuildings = buildings,
  whole = NONE,
  room = REALISTIC_SKYLINE_TRIANGLES,
): SkylineShapes {
  const shapes = new SkylineShapes(paint);
  const { x, z } = at(along);
  shapes.choose(of, whole, x, z, room);
  return shapes;
}

/** What is drawn of a frame: each building's middle, tallness, extent and cover, in the order drawn. */
interface Drawn {
  readonly x: number;
  readonly z: number;
  readonly ground: number;
  readonly whole: boolean;
  readonly top: number;
  readonly vertices: number;
  readonly cover: number;
}

function drawn(shapes: SkylineShapes, eye: { readonly x: number; readonly z: number }): Drawn[] {
  const found: { -readonly [Key in keyof Drawn]: Drawn[Key] }[] = [];
  for (let vertex = 0; vertex < shapes.vertices; vertex += 1) {
    const [x, ground, z, tallness] = shapes.place.subarray(vertex * 4, vertex * 4 + 4);
    if (x === undefined || z === undefined || ground === undefined || tallness === undefined) {
      throw new Error('a vertex with no place');
    }
    const y = shapes.position[vertex * 3 + 1] as number;
    const last = found.at(-1);
    if (last?.x === x && last.z === z) {
      last.top = Math.max(last.top, y);
      last.vertices += 1;
      continue;
    }
    const away = Math.hypot(x - eye.x, z - eye.z);
    found.push({
      x,
      z,
      ground,
      whole: tallness < 0,
      top: y,
      vertices: 1,
      cover: skylineCover(away, Math.abs(tallness), shapes.reach, shapes.furthest, tallness < 0),
    });
  }
  return found;
}

describe('what stands in the distance — #4643', () => {
  it('is the ride’s own planned buildings, vertex for vertex, and nothing else', () => {
    const shapes = chosen(300);
    const seen = drawn(shapes, at(300));
    expect(seen.length).toBeGreaterThan(20);
    expect(seen.length).toBe(shapes.buildings);
    let from = 0;
    for (const each of seen) {
      const plan = plans.find(
        ({ centroid }) => Math.fround(centroid.x) === each.x && Math.fround(centroid.z) === each.z,
      );
      if (plan === undefined) throw new Error('drawn, and never planned');
      expect(each.ground).toBe(Math.fround(plan.base));
      // Its walls and roof where the plan has them: not wider, higher or moved.
      const mapped = SKYLINE_ROLES.flatMap((role) => {
        const floats = plan.triangles[role];
        return Array.from({ length: floats.length / FOOTPRINT_VERTEX_FLOATS }, (_, vertex) =>
          Array.from(
            floats.subarray(vertex * FOOTPRINT_VERTEX_FLOATS, vertex * FOOTPRINT_VERTEX_FLOATS + 6),
          ),
        );
      });
      expect(each.vertices).toBe(mapped.length);
      const written = mapped.map((_, vertex) => [
        ...shapes.position.subarray((from + vertex) * 3, (from + vertex) * 3 + 3),
        ...shapes.normal.subarray((from + vertex) * 3, (from + vertex) * 3 + 3),
      ]);
      expect(written).toEqual(mapped);
      from += mapped.length;
    }
    expect(from).toBe(shapes.vertices);
  });

  it('is nothing where the map shows open country', () => {
    // Every building of the fixture but the farm is 1 300 m or more along.
    const country = mappedBuildingsOf([]);
    expect(chosen(300, country).vertices).toBe(0);
    // And behind a rider who has long left the town.
    const far = new SkylineShapes(paint);
    far.choose(buildings, NONE, at(0).x, at(0).z - 5_000, REALISTIC_SKYLINE_TRIANGLES);
    expect(far.vertices).toBe(0);
  });

  it('is drawn furthest first, so that what is nearer is painted over what is behind it', () => {
    const eye = at(900);
    const away = drawn(chosen(900), eye).map(({ x, z }) => Math.hypot(x - eye.x, z - eye.z));
    expect(away.length).toBeGreaterThan(50);
    expect(away).toEqual([...away].sort((a, b) => b - a));
  });

  it('reaches no further than a free ride is sure to have planned', () => {
    expect(skylineLimits(buildings)).toEqual({
      reach: SKYLINE_REACH_METRES,
      furthest: SKYLINE_FURTHEST_METRES,
    });
    const free = { ...buildings, plannedReach: 850 };
    const eye = at(900);
    const seen = drawn(chosen(900, free), eye).filter(({ cover }) => cover > 0);
    expect(seen.length).toBeGreaterThan(0);
    for (const { x, z } of seen) expect(Math.hypot(x - eye.x, z - eye.z)).toBeLessThan(850);
  });

  it('sees a tower before the houses round it', () => {
    expect(skylineTallness(6)).toBe(1);
    expect(skylineTallness(18)).toBe(2);
    expect(skylineTallness(400)).toBe(2.5);
    const eye = at(300);
    const seen = drawn(chosen(300), eye).filter(({ cover }) => cover > 0.1);
    const beyond = seen.filter(
      ({ x, z }) => Math.hypot(x - eye.x, z - eye.z) > SKYLINE_REACH_METRES,
    );
    expect(beyond.length).toBeGreaterThan(0);
    for (const { top, ground } of beyond) expect(top - ground).toBeGreaterThan(9);
  });

  it('takes the top of a tower mapped in parts to be as near as the rest of it', () => {
    // The part has no plinth and its base is 30 m up. It must not be counted
    // as a low building, and drop out while the tower under it stands.
    const tower = plans.find(
      ({ triangles, eaves, base }) => triangles.plinth.length > 0 && eaves - base > 40,
    );
    if (tower === undefined) throw new Error('the fixture has no tower');
    const part = {
      ...tower,
      base: tower.base + 30,
      eaves: tower.eaves + 6,
      triangles: { ...tower.triangles, plinth: new Float32Array(0) },
    };
    const shapes = chosen(300, mappedBuildingsOf([tower, part]));
    const grounds = new Set<number>();
    const tallnesses: number[] = [];
    for (let vertex = 0; vertex < shapes.vertices; vertex += 1) {
      grounds.add(shapes.place[vertex * 4 + 1] as number);
      tallnesses.push(shapes.place[vertex * 4 + 3] as number);
    }
    expect([...grounds]).toEqual([Math.fround(tower.base)]);
    expect(Math.min(...tallnesses)).toBe(2.5);
  });
});

describe('how much of the distance is drawn — #4643', () => {
  it('stays inside the room it is given, and draws the nearest of what it has none for', () => {
    const everything = chosen(900);
    for (const room of [0, 240, 1_500, 3_000, REALISTIC_SKYLINE_TRIANGLES, 1e6]) {
      const shapes = chosen(900, buildings, NONE, room);
      expect(shapes.vertices / 3).toBeLessThanOrEqual(Math.min(room, REALISTIC_SKYLINE_TRIANGLES));
      expect(shapes.reach).toBeLessThanOrEqual(everything.reach);
    }
    expect(chosen(900, buildings, NONE, 1_500).vertices).toBeGreaterThan(0);
    expect(chosen(900, buildings, NONE, 1_500).reach).toBeLessThan(everything.reach);
  });

  it('writes every building any of which could show before the next choice', () => {
    // The reach that is left must hold every building, or one would be missing
    // from a frame its cover says it is in.
    for (const along of [300, 600, 900, 1_100]) {
      const shapes = chosen(along);
      const eye = at(along);
      const written = new Set(drawn(shapes, eye).map(({ x, z }) => `${String(x)},${String(z)}`));
      const from = { x: eye.x, z: eye.z + SKYLINE_STRIDE_METRES };
      for (const plan of plans) {
        const { x, z } = plan.centroid;
        const cover = skylineCover(
          Math.hypot(x - from.x, z - from.z),
          skylineTallness(plan.eaves - plan.base),
          shapes.reach,
          shapes.furthest,
          false,
        );
        if (cover > 0.001) {
          expect(written.has(`${String(Math.fround(x))},${String(Math.fround(z))}`)).toBe(true);
        }
      }
    }
  });

  it('counts the triangles it writes', () => {
    const shapes = chosen(300);
    const eye = at(300);
    const written = drawn(shapes, eye).map(({ vertices }) => vertices / 3);
    const counted = drawn(shapes, eye).map(({ x, z }) => {
      const plan = plans.find(
        ({ centroid }) => Math.fround(centroid.x) === x && Math.fround(centroid.z) === z,
      );
      return plan === undefined ? 0 : skylineTriangles(plan);
    });
    expect(written).toEqual(counted);
  });
});

describe('nothing in the distance pops — #4643', () => {
  /** The most any building's cover changes in a metre, on a ride past the city. */
  function ridden(
    whole: (x: number, z: number) => ReadonlySet<number>,
    of: (along: number) => MappedBuildings | undefined,
    room: (along: number) => number,
  ): { readonly step: number; readonly most: number } {
    const shapes = new SkylineShapes(paint);
    const before = new Map<string, number>();
    let step = 0;
    let most = 0;
    let late = false;
    let first = true;
    for (let along = 300; along < 2_100; along += 1) {
      const eye = at(along);
      const now = of(along);
      if (now === undefined) {
        late = true;
        continue;
      }
      if (shapes.due(now, eye.x, eye.z)) {
        shapes.choose(now, whole(eye.x, eye.z), eye.x, eye.z, room(along), late);
      }
      shapes.ride(eye.x, eye.z);
      const covers = new Map<string, number>(
        drawn(shapes, eye).map(({ x, z, cover }) => [`${String(x)},${String(z)}`, cover]),
      );
      most = Math.max(most, covers.size);
      if (!first || late) {
        for (const key of new Set([...before.keys(), ...covers.keys()])) {
          step = Math.max(step, Math.abs((covers.get(key) ?? 0) - (before.get(key) ?? 0)));
        }
      }
      first = false;
      before.clear();
      for (const [key, cover] of covers) before.set(key, cover);
    }
    return { step, most };
  }

  /**
   * The most a cover may change over a metre ridden. The quickest is a reach
   * drawn in by ten metres over a far edge a fifth of it wide, a smoothstep's
   * steepest being half as steep again as a straight line: 1.5 × 11 / 100.
   */
  const GENTLE = 0.17;

  it('as a rider rides up to a city and through it', () => {
    const { step, most } = ridden(
      () => NONE,
      () => buildings,
      () => REALISTIC_SKYLINE_TRIANGLES,
    );
    expect(most).toBeGreaterThan(100);
    expect(step).toBeLessThan(GENTLE);
  });

  it('as the town thickens and leaves it less room', () => {
    const { step } = ridden(
      () => NONE,
      () => buildings,
      // Down by a structure's worth every fifty metres, to the least it is ever given
      // (`three-renderer.ts` §`SKYLINE_LEAST_ITEMS`).
      (along) => Math.max(6, 9 - Math.floor((along - 300) / 50)) * REALISTIC_TRIANGLES.structure,
    );
    expect(step).toBeLessThan(GENTLE);
  });

  it('when the ride’s map arrives while it is ridden (#4408): it comes out of the haze', () => {
    const { step, most } = ridden(
      () => NONE,
      (along) => (along < 700 ? undefined : buildings),
      () => REALISTIC_SKYLINE_TRIANGLES,
    );
    expect(most).toBeGreaterThan(100);
    expect(step).toBeLessThan(GENTLE);
  });

  it('is there at the start of a ride that had its map', () => {
    const shapes = chosen(300);
    expect(shapes.reach).toBeGreaterThan(SKYLINE_REACH_METRES / 2);
  });

  it('moves its reach by three metres for each one ridden, and not while the rider stands', () => {
    const shapes = new SkylineShapes(paint);
    const { x, z } = at(300);
    shapes.choose(buildings, NONE, x, z, REALISTIC_SKYLINE_TRIANGLES, true);
    expect(shapes.reach).toBe(0);
    shapes.ride(x, z);
    expect(shapes.reach).toBe(0);
    shapes.ride(x, z + 10);
    expect(shapes.reach).toBeCloseTo(10 * SKYLINE_REACH_PACE.out, 6);
  });

  it('hands a building the belt draws whole over where that one stands, and lets one it cannot go first', () => {
    const reach = SKYLINE_REACH_METRES;
    const cover = (away: number, whole: boolean): number =>
      skylineCover(away, 1, reach, SKYLINE_FURTHEST_METRES, whole);
    // Whole once the belt has begun to fade it; gone before the belt's is near.
    expect(cover(SKYLINE_HANDOVER_METRES[1], true)).toBe(1);
    expect(cover(SKYLINE_HANDOVER_METRES[0], true)).toBe(0);
    expect(cover(SKYLINE_LEAVES_METRES[1], false)).toBe(1);
    expect(cover(SKYLINE_LEAVES_METRES[0], false)).toBe(0);
    expect(cover(reach, false)).toBe(0);
  });

  it('tells the shader which the belt draws whole', () => {
    const eye = at(1_000);
    const near = plans.flatMap((plan, index) => {
      const away = Math.hypot(plan.centroid.x - eye.x, plan.centroid.z - eye.z);
      return away > 340 && away < 380 ? [index] : [];
    });
    expect(near.length).toBeGreaterThan(1);
    const [whole] = near as [number, ...number[]];
    const plan = plans[whole];
    const seen = drawn(chosen(1_000, buildings, new Set([whole])), eye);
    const marked = seen.filter((each) => each.whole);
    expect(marked.map(({ x, z }) => [x, z])).toEqual([
      [Math.fround(plan?.centroid.x ?? 0), Math.fround(plan?.centroid.z ?? 0)],
    ]);
  });

  it('is worked out on the GPU by the same arithmetic', () => {
    const shader = glslFunction(SKYLINE_COVER_GLSL, 'oylSkylineCover');
    for (let away = 100; away <= 2_000; away += 37) {
      for (const tallness of [1, 1.7, 2.5]) {
        for (const reach of [400, 1_300]) {
          for (const whole of [true, false]) {
            expect(shader(away, tallness, reach, 1_800, whole ? 1 : 0)).toBeCloseTo(
              skylineCover(away, tallness, reach, 1_800, whole),
              6,
            );
          }
        }
      }
    }
  });
});
