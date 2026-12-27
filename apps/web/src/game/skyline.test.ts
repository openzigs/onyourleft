// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The town in the distance — #4643: `skyline.ts`, read back off the numbers
 * the GPU is handed, against the plans of the ride's own buildings.
 */

import { describe, expect, it } from 'vitest';

import { FAR_AIR_GLSL, farAirEase } from './far-air';
import { FarTown, skylinePlanOf } from './far-town';
import { FOOTPRINT_VERTEX_FLOATS, footprintPlans } from './footprint-buildings';
import { glslFunction } from './glsl-testing';
import { landClassMask } from './land-class';
import { mappedBuildingsOf, type MappedBuildings } from './mapped-buildings';
import { REALISTIC_SKYLINE_TRIANGLES, REALISTIC_TRIANGLES } from './realistic-budget';
import {
  SKYLINE_COMING_GLSL,
  SKYLINE_COVER_GLSL,
  SKYLINE_FACTS_A_FRAME,
  SKYLINE_FADE_SHARE,
  SKYLINE_FURTHEST_METRES,
  SKYLINE_HANDOVER_METRES,
  SKYLINE_LEAVES_METRES,
  SKYLINE_REACH_METRES,
  SKYLINE_REACH_PACE,
  SKYLINE_ROLES,
  SKYLINE_STRIDE_METRES,
  SKYLINE_VERTEX_GLSL,
  SkylineShapes,
  skylineArrived,
  skylineCover,
  skylineReady,
  skylineRise,
  skylineTallness,
  skylineTriangles,
} from './skyline';
import { drawnRoadPosition } from './terrain';
import { FreeRide } from './testing/free-ride-town';
import { skylineCovers, skylinePlace, skylineStands } from './testing/skyline-covers';
import { skylineFixture } from './testing/urban-fixtures';
import { weathersRidden } from './testing/weathers';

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

type Plan = (typeof plans)[number];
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
    const whole = tallness < 0;
    const since = shapes.ridden - (shapes.seed[vertex * 2 + 1] as number);
    found.push({
      x,
      z,
      ground,
      whole,
      top: y,
      vertices: 1,
      cover: skylineCover(away, Math.abs(tallness), shapes.reach, shapes.furthest, whole, since),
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

  it('sees a tower before the houses round it', () => {
    expect(skylineTallness(6)).toBe(1);
    expect(skylineTallness(18)).toBe(2);
    expect(skylineTallness(22.5)).toBe(2.5);
    expect(skylineTallness(90)).toBe(5);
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
      on: 1,
      base: tower.base + 30,
      eaves: tower.eaves + 6,
      triangles: { ...tower.triangles, plinth: new Float32Array(0) },
    };
    const shapes = chosen(300, mappedBuildingsOf([{ ...tower, own: 1 }, part]));
    const grounds = new Set<number>();
    const tallnesses: number[] = [];
    for (let vertex = 0; vertex < shapes.vertices; vertex += 1) {
      grounds.add(shapes.place[vertex * 4 + 1] as number);
      tallnesses.push(shapes.place[vertex * 4 + 3] as number);
    }
    expect([...grounds]).toEqual([Math.fround(tower.base)]);
    expect(new Set(tallnesses).size).toBe(1);
    expect(tallnesses[0]).toBeCloseTo(skylineTallness(part.eaves - tower.base), 5);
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

  it('keeps a landmark far off ahead of the ordinary towers that fill the room — #4881', () => {
    const eye = at(300);
    const [model] = plans as [Plan];
    /** The first plan's shape, stood `away` metres ahead and across, and `height` tall. */
    const stood = (across: number, away: number, height: number): Plan => ({
      ...model,
      centroid: { x: eye.x + across, z: eye.z - away },
      eaves: model.base + height,
    });
    // Blocks of 24 m from 300 m out, three times what there is room for.
    const each = skylineTriangles(model);
    const blocks = Array.from({ length: (3 * REALISTIC_SKYLINE_TRIANGLES) / each }, (_, block) =>
      stood((block % 40) * 10 - 200, 300 + Math.floor(block / 40) * 20, 24),
    );
    const landmark = stood(0, 1_200, 300);
    const seen = drawn(chosen(300, mappedBuildingsOf([...blocks, landmark])), eye);
    const coverAt = (away: number): number[] =>
      seen.filter(({ z }) => Math.abs(eye.z - z - away) < 1).map(({ cover }) => cover);
    expect(coverAt(1_200)).toEqual([1]);
    // Control: the blocks fill the room, and the far ones of them are not drawn.
    expect(Math.min(...coverAt(300))).toBeGreaterThan(0.9);
    expect(seen.length).toBeLessThan(blocks.length / 2);
  });

  it('spends no room on what cannot show before the next choice — #4881', () => {
    // A tower a stride's length nearer is counted only a part of that nearer.
    const { shapes, eye } = { shapes: chosen(900, buildings, NONE, 1_500), eye: at(900) };
    expect(shapes.vertices).toBeGreaterThan(0);
    for (const { x, z, ground } of drawn(shapes, eye)) {
      const plan = plans.find(
        ({ centroid }) => Math.fround(centroid.x) === x && Math.fround(centroid.z) === z,
      );
      if (plan === undefined) throw new Error('the skyline drew a building of no plan');
      const tallness = skylineTallness(plan.eaves - ground);
      const away = Math.hypot(x - eye.x, z - eye.z);
      expect((away - SKYLINE_STRIDE_METRES) / tallness).toBeLessThan(shapes.reach);
    }
  });

  it.each([
    ['all the room there is', [REALISTIC_SKYLINE_TRIANGLES]],
    ['a room that cuts its reach short — #4881', [1_000]],
    ['a room that has just shrunk — #4881', [REALISTIC_SKYLINE_TRIANGLES, 1_000]],
  ])('writes every building any of which could show before the next choice, in %s', (_, rooms) => {
    // The reach that is left must hold every building, or one would be missing
    // from a frame its cover says it is in.
    for (const along of [300, 600, 900, 1_100]) {
      const eye = at(along);
      const shapes = new SkylineShapes(paint);
      for (const room of rooms) shapes.choose(buildings, NONE, eye.x, eye.z, room);
      const written = new Set(drawn(shapes, eye).map(({ x, z }) => `${String(x)},${String(z)}`));
      for (const stride of [SKYLINE_STRIDE_METRES, -SKYLINE_STRIDE_METRES]) {
        const from = { x: eye.x, z: eye.z + stride };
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

/**
 * The most a cover may change over a metre ridden. The quickest is a reach
 * drawn in by ten metres over a far edge a fifth of it wide, a smoothstep's
 * steepest being half as steep again as a straight line: 1.5 × 11 / 100.
 */
const GENTLE = 0.17;

describe('nothing in the distance pops — #4643', () => {
  /** The most any building's cover changes in a metre, on a ride past the city. */
  function ridden(
    whole: (x: number, z: number) => ReadonlySet<number>,
    of: (along: number) => MappedBuildings | undefined,
    room: (along: number) => number,
  ): { readonly step: number; readonly most: number } {
    const shapes = new SkylineShapes(paint);
    let before = new Map<number, number>();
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
      const covers = skylineCovers(shapes, eye.x, eye.z);
      most = Math.max(most, covers.size);
      if (!first || late) {
        for (const [key, cover] of covers) {
          step = Math.max(step, Math.abs(cover - (before.get(key) ?? 0)));
        }
        for (const [key, cover] of before) if (!covers.has(key)) step = Math.max(step, cover);
      }
      first = false;
      before = covers;
    }
    return { step, most };
  }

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
      // Down by a structure's worth every fifty metres, to six.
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
      // A tower of 90 m counts 5 times nearer, and one of 360 m ten (#4881).
      for (const tallness of [1, 1.7, 2.5, 5, 10]) {
        // The shortest is a dense city's, where alone the tallest fade by it.
        for (const reach of [140, 400, 1_300]) {
          for (const whole of [true, false]) {
            for (const since of [0, 9, 28, 1e3]) {
              expect(shader(away, tallness, reach, 1_800, whole ? 1 : 0, since)).toBeCloseTo(
                skylineCover(away, tallness, reach, 1_800, whole, since),
                6,
              );
            }
          }
        }
      }
    }
  });
});

describe('a building that arrives, as the GPU draws it — #4829', () => {
  it('is worked out by the same arithmetic', () => {
    const arrived = glslFunction(SKYLINE_COMING_GLSL, 'oylSkylineArrived');
    const rise = glslFunction(SKYLINE_COMING_GLSL, 'oylSkylineRise');
    for (let since = 0; since <= 80; since += 7) {
      expect(arrived(since)).toBeCloseTo(skylineArrived(since), 6);
      expect(rise(-3.5, since)).toBeCloseTo(skylineRise(-3.5, since), 6);
    }
    expect([skylineArrived(0), skylineArrived(1e3)]).toEqual([0, 1]);
    expect([skylineRise(4, 0), skylineRise(4, 1e3)]).toEqual([4, 0]);
  });

  it('is what the vertex shader draws: its cover as it arrives, at the height it has got to', () => {
    expect(SKYLINE_VERTEX_GLSL).toContain(
      'vOylSkyAt.z *= oylSkylineArrived( oylSkyRidden - oylSkyComing.x );',
    );
    expect(SKYLINE_VERTEX_GLSL).toContain(
      'transformed.y += oylSkylineRise( oylSkyComing.y, oylSkyRidden - oylSkyComing.z );',
    );
  });
});

describe('what the air leaves of a building — #4643', () => {
  it('never falls as the rider comes nearer, in every weather, across both of its forms', () => {
    // The belt's own building and the shape over it breathe one air
    // (`skyline-belt.test.ts` holds that their materials do), so what is left
    // of the walls' colour is this, whatever share of each is drawn. From
    // where a house has faded in to the rider's own street.
    const from = SKYLINE_REACH_METRES * (1 - SKYLINE_FADE_SHARE);
    for (const { name, density } of weathersRidden()) {
      const ease = farAirEase(density);
      const deep = glslFunction(FAR_AIR_GLSL, 'oylFogEased');
      let before = 0;
      for (let away = from; away > 20; away -= 5) {
        const left = Math.exp(-((density * (deep(away, ease) as number)) ** 2));
        const shape = skylineCover(away, 1, SKYLINE_REACH_METRES, SKYLINE_FURTHEST_METRES, true);
        // Within the belt's reach the building itself stands under the shape.
        const drawn = away < SKYLINE_HANDOVER_METRES[1] ? 1 : shape;
        const contrast = left * drawn;
        expect(contrast, `${name} at ${String(away)} m`).toBeGreaterThanOrEqual(before);
        before = contrast;
      }
    }
  });
});

describe('what choosing the skyline costs a frame — #4643', () => {
  it('reads a city of thousands over a few frames, and a town in the one it comes in', () => {
    const thousands = mappedBuildingsOf(
      Array.from(
        { length: 4 * SKYLINE_FACTS_A_FRAME },
        (_, at) => plans[at % plans.length] as Plan,
      ),
    );
    expect([1, 2, 3, 4].map(() => skylineReady(thousands))).toEqual([false, false, false, true]);
    expect(skylineReady({ ...buildings })).toBe(true);
    // #4829: a free ride's distance is read as it comes, and not off its plans.
    expect(skylineReady({ ...thousands, far: new FarTown() })).toBe(true);
  });

  it('looks at each building of the town a few times, and at none for the sake of another', () => {
    // A third of them parts on a `min_height`: for each of those the first
    // form of this looked at every other building for the ground under it.
    const reads = (count: number): number => {
      let read = 0;
      const town = Array.from({ length: count }, (_, index) => {
        const plan = plans[index % plans.length] as (typeof plans)[number];
        const { centroid, triangles, ...rest } = plan;
        const part = index % 3 === 0;
        return Object.defineProperty(
          {
            ...rest,
            base: part ? plan.base + 20 : plan.base,
            triangles: part ? { ...triangles, plinth: new Float32Array(0) } : triangles,
          },
          'centroid',
          {
            enumerable: true,
            get: () => {
              read += 1;
              return centroid;
            },
          },
        ) as unknown as (typeof plans)[number];
      });
      const set = mappedBuildingsOf(town);
      read = 0;
      chosen(300, set);
      return read;
    };
    // What is written is bounded by its triangles, so only the looking grows.
    expect(reads(6_000) - reads(3_000)).toBeLessThan(6 * 3_000);
  });
});

describe('a free ride’s town in the distance — #4829', () => {
  interface Metre {
    readonly along: number;
    readonly covers: ReadonlyMap<number, number>;
    /** The most any building's cover, and any building's height, changed over the metre. */
    readonly step: number;
    readonly rise: number;
  }

  /** What is drawn of the town every metre of a free ride whose worker answers one message a metre. */
  function ridden(ride: FreeRide, from: number, to: number): readonly Metre[] {
    const shapes = new SkylineShapes(paint);
    const metres: Metre[] = [];
    let before = new Map<number, number>();
    let stood = new Map<number, number>();
    let late = false;
    for (let along = from; along <= to; along += 1) {
      ride.rideTo(along, 1);
      const now = ride.buildings;
      const eye = at(along);
      if (now === undefined) {
        late = true;
        continue;
      }
      if (shapes.due(now, eye.x, eye.z)) {
        shapes.choose(now, NONE, eye.x, eye.z, REALISTIC_SKYLINE_TRIANGLES, late);
      }
      shapes.ride(eye.x, eye.z);
      const covers = skylineCovers(shapes, eye.x, eye.z);
      const stands = skylineStands(shapes);
      let step = 0;
      let rise = 0;
      for (const [key, cover] of covers) {
        step = Math.max(step, Math.abs(cover - (before.get(key) ?? 0)));
        const was = stood.get(key);
        if (was !== undefined && cover > 0 && (before.get(key) ?? 0) > 0) {
          rise = Math.max(rise, Math.abs((stands.get(key) as number) - was));
        }
      }
      for (const [key, cover] of before) if (!covers.has(key)) step = Math.max(step, cover);
      metres.push({ along, covers, step, rise });
      before = covers;
      stood = stands;
    }
    return metres;
  }

  it('is found from the country, a kilometre off: every building the rider will come to', () => {
    const ride = new FreeRide(city);
    const eye = at(640);
    const away = ({ centroid }: Plan): number => Math.hypot(centroid.x - eye.x, centroid.z - eye.z);
    // The town begins at 1 300 m. The near plans hold the lone farm of it.
    const { covers } = ridden(ride, 100, 640).at(-1) as Metre;
    expect(ride.buildings?.plans.filter((plan) => away(plan) > 700)).toHaveLength(0);
    // The road the rider was first on ends at 2 000 m, short of the town's end.
    // What stands there is what is planned whole once the rider is among it.
    const come = new Map<number, Plan>();
    for (let along = 640; along <= 2_100; along += 1) {
      ride.rideTo(along, 1);
      for (const plan of ride.buildings?.plans ?? []) {
        come.set(skylinePlace(plan.centroid.x, plan.centroid.z), plan);
      }
    }
    let found = 0;
    for (const [place, plan] of come) {
      const cover = skylineCover(
        away(plan),
        skylineTallness(plan.eaves - plan.ground),
        SKYLINE_REACH_METRES,
        SKYLINE_FURTHEST_METRES,
        false,
      );
      expect(covers.get(place) ?? 0, `${String(Math.round(away(plan)))} m off`).toBeCloseTo(
        cover,
        1,
      );
      if (cover > 0.05 && away(plan) > 800) found += 1;
    }
    expect(found).toBeGreaterThan(50);
  });

  it('steps nowhere as it is planned, ridden up to and ridden through', () => {
    const ride = new FreeRide(city);
    const metres = ridden(ride, 100, 2_100);
    // It did arrive mid-ride, and a little at a time.
    const steps = ride.replies.flatMap((reply) => (reply.kind === 'far' ? [reply.step] : []));
    expect(steps.filter(({ buildings: found }) => found.length > 0).length).toBeGreaterThan(5);
    expect(Math.max(...metres.map(({ covers }) => covers.size))).toBeGreaterThan(100);
    const worst = metres.reduce((a, b) => (b.step > a.step ? b : a));
    expect(worst.step, `at ${String(worst.along)} m`).toBeLessThan(GENTLE);
  });

  /** The fixture's town as a free ride's distance, each building by its place in `plans`. */
  function wholeTown(only: (plan: Plan) => boolean = () => true): MappedBuildings {
    const far = new FarTown();
    plans.forEach((plan, place) => {
      if (!only(plan)) return;
      far.add({
        place,
        ...plan.centroid,
        tallness: skylineTallness(plan.eaves - plan.ground),
        triangles: skylineTriangles(plan),
        plan: skylinePlanOf(plan),
      });
    });
    return { ...mappedBuildingsOf(plans.map((plan, place) => ({ ...plan, place }))), far };
  }

  it('is given no more than the room there is, the nearest of it', () => {
    const everything = chosen(900, wholeTown());
    expect(everything.buildings).toBe(chosen(900).buildings);
    for (const room of [240, 1_500]) {
      // Come all at once to a ride whose reach is as far as it goes.
      const shapes = chosen(900, { ...wholeTown(), far: new FarTown() }, NONE, room);
      expect(shapes.reach).toBe(SKYLINE_REACH_METRES);
      shapes.choose(wholeTown(), NONE, at(900).x, at(900).z, room);
      expect(shapes.vertices).toBeGreaterThan(0);
      expect(shapes.vertices / 3).toBeLessThanOrEqual(room);
      const eye = at(900);
      const far = (each: SkylineShapes): number =>
        Math.max(...drawn(each, eye).map(({ x, z }) => Math.hypot(x - eye.x, z - eye.z)));
      expect(far(shapes)).toBeLessThan(far(everything));
    }
  });

  it('shows at once the shape of a building the belt has just let go, however late it came', () => {
    const eye = at(1_000);
    const away = ({ centroid }: Plan): number => Math.hypot(centroid.x - eye.x, centroid.z - eye.z);
    const one = plans.findIndex((plan) => away(plan) > 310 && away(plan) < 340);
    expect(one).toBeGreaterThanOrEqual(0);
    const shapes = new SkylineShapes(paint);
    const before = { ...wholeTown(), far: new FarTown() };
    shapes.choose(before, NONE, eye.x, eye.z, REALISTIC_SKYLINE_TRIANGLES);
    // It comes with the belt drawing it, and is let go a few metres on.
    const after = wholeTown((plan) => plan === plans[one]);
    shapes.choose(after, new Set([one]), eye.x, eye.z, REALISTIC_SKYLINE_TRIANGLES);
    shapes.choose(after, NONE, eye.x, eye.z, REALISTIC_SKYLINE_TRIANGLES);
    expect([...skylineCovers(shapes, eye.x, eye.z).values()]).toEqual([1]);
  });

  it('eases a building to the ground a later view of the road puts it on', () => {
    // Over a hill: how high the town stands is read off the road nearest it,
    // and the first view of the road ends before the town does.
    const climb = (along: number): number => 10 + 40 * Math.sin(along / 400);
    const ride = new FreeRide(city, { climb });
    const metres = ridden(ride, 100, 1_900);
    const moved = ride.replies.some(
      (reply) => reply.kind === 'far' && reply.step.grounds.length > 0,
    );
    expect(moved).toBe(true);
    const worst = metres.reduce((a, b) => (b.rise > a.rise ? b : a));
    expect(worst.rise).toBeGreaterThan(0);
    expect(worst.rise, `at ${String(worst.along)} m`).toBeLessThan(2);
  });
});
