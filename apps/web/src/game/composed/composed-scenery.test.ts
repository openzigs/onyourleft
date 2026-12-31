// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * What a composition stands beside the road — #4645 — read back from the
 * placer and through `sceneFrame`, the path the renderer consumes. The road,
 * the land and the rows are all made up (`fixture-testing.ts`, ADR 0112
 * D-6.4).
 */

import { describe, expect, it } from 'vitest';

import { inParts } from '../../testing/in-parts';

import { metres, metresPerSecond, type RouteProfile } from '@onyourleft/domain';

import { CAMERA_BEHIND_METRES } from '../camera';
import {
  cityStreetscapeFixture,
  rowTownFixture,
  streetBeside,
} from '../footprint-fixtures-testing';
import { footwayGround } from '../footway-surfaces';
import { landClassMask } from '../land-class';
import { terrainHeightAt } from '../landform';
import { rideScenerySteps } from '../late-scenery';
import { onMappedGround } from '../mapped-buildings';
import { distanceToDrawnRoad, nearestOnDrawnRoad } from '../road-grid';
import {
  circuitRoute,
  levelHairpinRoute,
  northRoute,
  steepValleyRoute,
  valleyRoute,
  windingRoute,
} from '../route-fixtures-testing';
import { scatterSeed, type ScatterItem } from '../scatter';
import { sceneFrame, type SceneInput } from '../scene';
import { SCENERY_SPECIES, shapeNameFor } from '../scenery-plan';
import { PLOT_METRES } from '../settlements';
import { atStartLine } from '../simulation';
import { finished } from '../steps';
import { LIGHT_AGREE_METRES } from '../stored-light';
import { corridorOrigin, drawnRoadPosition, ROAD_WIDTH_METRES } from '../terrain';
import { walkedGroundMargin } from '../walked-ground';
import {
  COMPOSED_BEHIND_METRES,
  COMPOSED_FURNITURE_METRES,
  COMPOSED_PIECES_METRES,
  COMPOSED_ROAD_METRES,
  COMPOSED_SEPARATION_SHARE,
  COMPOSED_STEP_METRES,
  composedInView,
  coversAll,
  coversAny,
  coveredBy,
  looksFor,
  nearerThan,
  unmappedGround,
  type ComposedGround,
  type ComposedPiece,
} from './composed-scenery';
import { COMPOSED_ROCKS, type Composition } from './composition-file';
import {
  fixtureComposition,
  fixtureLamps,
  fixtureParkland,
  fixtureRow,
  type RawRow,
} from './fixture-testing';

const HALF_ROAD = ROAD_WIDTH_METRES / 2;
const REACH = 400;

const PARK = fixtureParkland();
const SCENERY = finished(
  rideScenerySteps(PARK.corridor, PARK.profile, { facadeKit: false, streetNames: false }),
);
const SEED = scatterSeed(PARK.profile);
const LAND = SCENERY.land;
const FOOTWAYS = footwayGround(PARK.corridor, PARK.profile, PARK.origin, SEED, LAND);
const GROUND: ComposedGround = {
  profile: PARK.profile,
  origin: PARK.origin,
  seed: SEED,
  land: LAND,
  footways: FOOTWAYS,
  buildings: SCENERY.buildings,
};

function rows(plants: readonly RawRow[], furniture: readonly RawRow[] = []): Composition {
  return fixtureComposition({ plants, furniture });
}

/** Every plant and piece met over a ride of the route, each once. */
function met(composition: Composition, ground: ComposedGround) {
  const plants = new Set<ScatterItem>();
  const furniture = new Set<ComposedPiece>();
  for (let at = 0; at < ground.profile.totalDistance; at += 20) {
    const seen = composedInView(composition, ground, at, at - 60, at + REACH);
    for (const plant of seen.plants) plants.add(plant);
    for (const piece of seen.furniture) furniture.add(piece);
  }
  return { plants: [...plants], furniture: [...furniture] };
}

function beside(item: { readonly x: number; readonly z: number }, ground = GROUND) {
  const near = nearestOnDrawnRoad(ground.profile, ground.origin, item.x, item.z, 200);
  if (near === undefined) throw new Error('an item off the road');
  return near;
}

/** What stands on one side from `from` to `to`, by how it stands to the road. */
function on(items: readonly ScatterItem[], side: 1 | -1, from: number, to: number) {
  return items.filter((item) => {
    const { along, lateral } = beside(item);
    return Math.sign(lateral) === side && along >= from && along < to;
  });
}

describe('where a row’s plants stand — #4645', () => {
  const avenue = rows([fixtureRow()], [fixtureLamps()]);
  const { plants } = met(avenue, GROUND);

  it('stands an avenue in its band beside the road, about as many as the row has slots', () => {
    const left = on(plants, -1, 0, 3_000);
    expect(left.length).toBeGreaterThan(200);
    expect(left.length).toBeLessThanOrEqual(250);
    for (const plant of left) {
      const { distance } = beside(plant);
      expect(distance).toBeGreaterThanOrEqual(HALF_ROAD + 3 - 0.1);
      expect(distance).toBeLessThanOrEqual(HALF_ROAD + 5 + 0.1);
    }
  });

  it('stands none where the map has water, a playground, a pitch or a building, and does beside each', () => {
    for (const [from, to] of [
      [505, 595],
      [905, 995],
      [1_105, 1_195],
    ] as const) {
      expect(on(plants, 1, from, to), `${String(from)} m`).toHaveLength(0);
      expect(on(plants, -1, from, to).length, `${String(from)} m, across the road`).toBeGreaterThan(
        3,
      );
    }
    const buildings = SCENERY.buildings;
    expect(buildings.plans.length).toBeGreaterThan(0);
    // The same row over the same road without its buildings plants the ground they stand on.
    const over = met(avenue, { ...GROUND, buildings: undefined }).plants.filter((plant) =>
      onMappedGround(buildings, plant.x, plant.z),
    );
    expect(over.length).toBeGreaterThan(0);
    expect(plants.filter((plant) => onMappedGround(buildings, plant.x, plant.z))).toHaveLength(0);
  });

  it('moves a tree out past a footway in its way, rather than leaving the avenue a gap', () => {
    const past = on(plants, 1, 1_710, 1_990);
    expect(past.length).toBeGreaterThan(15);
    for (const plant of past) {
      const margin = walkedGroundMargin(plant);
      expect(FOOTWAYS.distance(plant.x, plant.z, margin)).toBeGreaterThanOrEqual(margin);
      expect(beside(plant).distance).toBeGreaterThan(HALF_ROAD + 5);
    }
  });

  it('keeps every trunk off the road where a row asks for less room than one needs', () => {
    const tight = met(rows([fixtureRow({ near: 0, far: 0, grow: { oak: 1 } })]), GROUND).plants;
    expect(tight.length).toBeGreaterThan(100);
    for (const plant of tight) {
      expect(beside(plant).distance).toBeGreaterThanOrEqual(HALF_ROAD + COMPOSED_ROAD_METRES);
    }
  });

  it('takes two things to be nearer than a length by the straight line between them — #4932', () => {
    const at = (x: number, z: number) => ({ x, z });
    for (const [x, z] of [
      [3, 4],
      [-4, 3],
      [5, 0],
      [0, -5],
    ] as const) {
      expect(nearerThan(5.01, at(1, 1), at(1 + x, 1 + z))).toBe(true);
      expect(nearerThan(5, at(1, 1), at(1 + x, 1 + z))).toBe(false);
    }
    // Within it either way alone, and past it across.
    expect(nearerThan(5, at(0, 0), at(4, 4))).toBe(false);
  });

  it('stands no two plants in each other, nor one in a lamp post', () => {
    const thick = met(
      rows([fixtureRow({ every: 3, group: 3, far: 20 })], [fixtureLamps({ near: 3 })]),
      GROUND,
    );
    expect(thick.plants.length).toBeGreaterThan(300);
    const nearest = (plant: ScatterItem, others: readonly { x: number; z: number }[]) =>
      Math.min(
        ...others.flatMap((other) =>
          other === plant ? [] : [Math.hypot(plant.x - other.x, plant.z - other.z)],
        ),
      );
    const apart = Math.min(...thick.plants.map((plant) => nearest(plant, thick.plants)));
    expect(apart).toBeGreaterThanOrEqual(COMPOSED_SEPARATION_SHARE * (8 + 8));
    const offPosts = Math.min(...thick.plants.map((plant) => nearest(plant, thick.furniture)));
    expect(offPosts).toBeGreaterThanOrEqual(COMPOSED_FURNITURE_METRES);
  });

  it('sets the lamps at the road’s edge, facing it, and none on water or a building', () => {
    const lamps = rows([], [fixtureLamps({ near: 2.5 })]);
    const { furniture } = met(lamps, GROUND);
    expect(furniture.length).toBeGreaterThan(60);
    for (const piece of furniture) {
      const { along, distance } = beside(piece);
      expect(distance).toBeCloseTo(HALF_ROAD + 2.5, 1);
      expect(along > 505 && along < 595).toBe(false);
      expect(onMappedGround(SCENERY.buildings, piece.x, piece.z)).toBe(false);
    }
    const [lamp] = composedInView(lamps, GROUND, 0, 0, 100).furniture;
    const { lateral } = beside(lamp as { x: number; z: number });
    expect(lateral).toBeGreaterThan(0);
    // Its own +z points back at the road, which runs along +z through x = 0.
    expect(Math.sin(lamp?.rotation ?? 0) * (lamp?.x ?? 0)).toBeLessThan(-5);
  });

  it('stands each piece at the height of the ground beside its own stretch of road', () => {
    const hill = unmappedGround(valleyRoute());
    const { profile, origin, seed, land } = hill;
    const { furniture } = met(rows([], [fixtureLamps({ to: 2_000, side: 'both' })]), hill);
    const heights = furniture.map((piece) => {
      const { along, lateral } = beside(piece, hill);
      expect(piece.y).toBeCloseTo(terrainHeightAt(profile, origin, seed, along, lateral, land), 6);
      return piece.y;
    });
    expect(heights.length).toBeGreaterThan(60);
    // The road falls, so a height of its own is not one height for all.
    expect(Math.max(...heights) - Math.min(...heights)).toBeGreaterThan(10);
  });

  it('sets no lamp on a footway', () => {
    // Lamps wanted where the footway runs, 6 m from the road's middle.
    const { furniture } = met(rows([], [fixtureLamps({ near: 6 - HALF_ROAD })]), GROUND);
    const along = furniture.map((piece) => beside(piece).along);
    expect(along.filter((each) => each > 1_705 && each < 1_995)).toEqual([]);
    expect(along.filter((each) => each > 1_400 && each < 1_695).length).toBeGreaterThan(5);
  });

  it('stands no bench in a lamp post’s way, however the two rows drift past each other', () => {
    const lamps = fixtureLamps();
    const benches = fixtureLamps({ name: 'benches', kind: 'bench', near: 2.2, every: 11 });
    const kinds = (furniture: readonly RawRow[]) => {
      const { furniture: stood } = met(rows([], furniture), GROUND);
      const of = (kind: string) => stood.filter((piece) => piece.kind === kind);
      return { lamps: of('lamp-post'), benches: of('bench') };
    };
    const tooNear = (first: readonly { x: number; z: number }[], second: typeof first): number =>
      first.filter((one) =>
        second.some((two) => Math.hypot(one.x - two.x, one.z - two.z) < COMPOSED_PIECES_METRES),
      ).length;
    const alone = { lamps: kinds([lamps]).lamps, benches: kinds([benches]).benches };
    const clash = tooNear(alone.benches, alone.lamps);
    expect(clash).toBeGreaterThan(10);
    // Two whose pieces are in different hundreds of metres are among them.
    const seams = alone.benches.filter(
      (bench) =>
        tooNear(
          [bench],
          alone.lamps.filter(({ z }) => Math.floor(z / 100) !== Math.floor(bench.z / 100)),
        ) > 0,
    );
    expect(seams.length).toBeGreaterThan(0);
    // The row the file names first keeps every piece; the other gives up those in its way.
    const lampsFirst = kinds([lamps, benches]);
    expect(lampsFirst.lamps).toHaveLength(alone.lamps.length);
    expect(lampsFirst.benches).toHaveLength(alone.benches.length - clash);
    expect(tooNear(lampsFirst.benches, lampsFirst.lamps)).toBe(0);
    const benchesFirst = kinds([benches, lamps]);
    expect(benchesFirst.benches).toHaveLength(alone.benches.length);
    expect(tooNear(benchesFirst.benches, benchesFirst.lamps)).toBe(0);
  });

  it('leaves the ground nearer another pass of the road to that pass', () => {
    // Two straights 16 m apart, so what stands past 8 m on the inside is nearer the other.
    const folded = unmappedGround(levelHairpinRoute(8, 1_000));
    const row = { to: 900, near: 6, far: 12 };
    const { plants: stood, furniture } = met(
      rows([fixtureRow(row)], [fixtureLamps({ to: 900, near: 6, side: 'both' })]),
      folded,
    );
    // The first pass runs along +z through x = 0, and the second at x = -16.
    for (const items of [stood, furniture]) {
      expect(items.filter(({ x }) => x > 0).length).toBeGreaterThan(15);
      expect(items.filter(({ x }) => x < 0)).toHaveLength(0);
    }
  });

  it('stands no plant in a stream or on its banks', () => {
    const valley = unmappedGround(valleyRoute());
    // The stream crosses at the valley's floor, 1 000 m along.
    const along = met(rows([fixtureRow()]), valley).plants.map(
      (plant) => beside(plant, valley).along,
    );
    expect(along.filter((each) => Math.abs(each - 1_000) < 28)).toEqual([]);
    expect(along.filter((each) => Math.abs(each - 1_000) < 100).length).toBeGreaterThan(10);
  });

  it('grows a row asked for beside water there alone, and one asked never to, everywhere else', () => {
    const only = met(rows([fixtureRow({ water: 'only', near: 0.5, far: 1 })]), GROUND).plants;
    const never = met(rows([fixtureRow({ water: 'never' })]), GROUND).plants;
    expect(on(only, -1, 0, 3_000)).toHaveLength(0);
    expect(on(never, 1, 480, 620).filter((p) => Math.abs(beside(p).along - 550) < 45)).toEqual([]);
    expect(on(never, 1, 100, 400).length).toBeGreaterThan(15);
    // Water the row can stand before: 12 m out and further.
    const lake = { ...PARK.corridor, landUse: [], paths: [] };
    const behind: ComposedGround = {
      ...unmappedGround(PARK.profile),
      land: {
        ...landClassMask(lake),
        classAt: (x: number, z: number) => (Math.abs(x) > 15 && z < 300 ? 'water' : 'park'),
      },
    };
    const bank = met(rows([fixtureRow({ water: 'only' })]), behind).plants;
    expect(bank.length).toBeGreaterThan(20);
    expect(bank.every((plant) => plant.z < 310)).toBe(true);
  });

  it('grows a row asked for on one kind of land on no other', () => {
    expect(met(rows([fixtureRow({ on: ['wood'] })]), GROUND).plants).toHaveLength(0);
    expect(met(rows([fixtureRow({ on: ['park'] })]), GROUND).plants.length).toBeGreaterThan(300);
    // A ride with no map data is asked nothing.
    expect(
      met(rows([fixtureRow({ on: ['wood'] })]), unmappedGround(PARK.profile)).plants.length,
    ).toBeGreaterThan(300);
  });

  it('draws every species and rock a file may name as itself', () => {
    for (const species of SCENERY_SPECIES) {
      expect(species.id === 'wild' || looksFor(species.id).length > 0, species.id).toBe(true);
      for (const look of looksFor(species.id)) {
        expect(species.shapes).toContain(shapeNameFor(look.kind, look.setting, look.variant));
      }
    }
    for (const [rock, shape] of Object.entries(COMPOSED_ROCKS)) {
      expect(looksFor(rock).map((l) => shapeNameFor(l.kind, l.setting, l.variant))).toEqual([
        shape,
      ]);
    }
  });
});

describe('the same planting on every ride and every lap — #4645', () => {
  const loop = circuitRoute(166);
  const length = loop.totalDistance;
  const ground = unmappedGround(loop);
  const composition = fixtureComposition({
    lengthMetres: Math.ceil(length),
    covers: [[0, length]],
    plants: [
      fixtureRow({ to: length }),
      fixtureRow({ name: 'over the line', from: length - 100, to: length + 100, near: 9, far: 12 }),
    ],
    furniture: [fixtureLamps({ to: length })],
  });
  const at = (rider: number) =>
    composedInView(composition, ground, rider, rider - 60, rider + REACH);
  const places = (items: readonly { readonly x: number; readonly z: number }[]) =>
    items.map(({ x, z }) => `${x.toFixed(3)} ${z.toFixed(3)}`).sort();

  it('is a loop whose last hundred metres are short, so a stride of whole chunks would miss them', () => {
    expect(length % 100).toBeGreaterThan(10);
    expect(length % 100).toBeLessThan(90);
  });

  it('stands on the second lap where it stood on the first', () => {
    for (let rider = 0; rider < length; rider += 88) {
      const first = at(rider);
      const plants = places(first.plants);
      const pieces = places(first.furniture);
      // Whole steps, so both riders are gathered for from the same place.
      const again = at(rider + length - ((rider + length) % COMPOSED_STEP_METRES) + 0);
      expect(plants.length).toBeGreaterThan(10);
      expect(pieces.length).toBeGreaterThan(3);
      // A step's own metres may bring in or drop one at the edge of its distance.
      const lost = plants.filter((plant) => !places(again.plants).includes(plant));
      expect(lost.length).toBeLessThanOrEqual(4);
    }
  });

  it('has no gap at the start line, from either side of it', () => {
    for (const rider of [length - 60, length - 8, length + 8]) {
      const along = at(rider).plants.map((plant) => beside(plant, ground).along);
      const past = along.filter((each) => each < 60);
      const before = along.filter((each) => each > length - 25);
      // The row that runs past the line stands on past it, in a band of its own.
      const over = at(rider).plants.filter((plant) => {
        const { along: each, distance } = beside(plant, ground);
        return each < 90 && distance > HALF_ROAD + 8.5;
      });
      expect(over.length, `over the line from ${rider.toFixed(0)}`).toBeGreaterThan(3);
      expect(past.length, `past the line from ${rider.toFixed(0)}`).toBeGreaterThan(6);
      expect(before.length, `before it from ${rider.toFixed(0)}`).toBeGreaterThan(2);
    }
  });

  it.each([0.2, 2.2, 41])(
    'keeps its plants and pieces apart across a start line whose last hundred metres are %s m',
    (left) => {
      let radius = 166;
      for (let tries = 0; tries < 20; tries += 1) {
        radius *= (1_000 + left) / circuitRoute(radius).totalDistance;
      }
      const short = circuitRoute(radius);
      expect(short.totalDistance % 100).toBeCloseTo(left, 3);
      const thick = fixtureComposition({
        lengthMetres: Math.ceil(short.totalDistance),
        covers: [],
        plants: Array.from({ length: 4 }, (_, at) =>
          fixtureRow({ name: `row ${String(at)}`, to: short.totalDistance, every: 3, group: 3 }),
        ),
        furniture: [
          fixtureLamps({ to: short.totalDistance, every: 3 }),
          fixtureLamps({ name: 'benches', kind: 'bench', to: short.totalDistance, every: 3.7 }),
        ],
      });
      const { plants, furniture } = met(thick, unmappedGround(short));
      expect(plants.length).toBeGreaterThan(100);
      expect(furniture.length).toBeGreaterThan(100);
      const apart = (items: readonly { readonly x: number; readonly z: number }[]) =>
        Math.min(
          ...items.flatMap((one, at) =>
            items.slice(at + 1).map((two) => Math.hypot(one.x - two.x, one.z - two.z)),
          ),
        );
      expect(apart(plants)).toBeGreaterThanOrEqual(COMPOSED_SEPARATION_SHARE * (8 + 8));
      expect(apart(furniture)).toBeGreaterThanOrEqual(COMPOSED_PIECES_METRES);
    },
  );

  it('hands a frame the same arrays until the rider has gone a step', () => {
    const first = at(400);
    expect(at(400 + COMPOSED_STEP_METRES - 0.5)).toBe(first);
    expect(at(400 + COMPOSED_STEP_METRES)).not.toBe(first);
  });

  it('leaves what the rider has passed out of the frame', () => {
    const { plants, furniture } = composedInView(
      rows([fixtureRow()], [fixtureLamps({ every: 10 })]),
      GROUND,
      400,
      300,
      800,
    );
    for (const items of [plants, furniture]) {
      const along = items.map((item) => item.z);
      expect(Math.min(...along)).toBeGreaterThanOrEqual(400 - COMPOSED_BEHIND_METRES - 1);
      expect(Math.min(...along)).toBeLessThan(400);
    }
  });

  it('carries the planting as far behind as a route’s stored light looks for it', () => {
    const avenue = rows([fixtureRow()]);
    const { plants } = composedInView(avenue, GROUND, 403.9, 340, 800);
    const camera = 403.9 - CAMERA_BEHIND_METRES;
    const all = met(avenue, GROUND).plants;
    const compared = all.filter(
      ({ x, z }) => z < camera && Math.hypot(x, z - camera) <= LIGHT_AGREE_METRES,
    );
    expect(compared.length).toBeGreaterThan(4);
    expect(compared.filter((plant) => !plants.includes(plant))).toEqual([]);
    // Wherever between two steps the rider is.
    expect(COMPOSED_BEHIND_METRES).toBeGreaterThanOrEqual(
      LIGHT_AGREE_METRES + CAMERA_BEHIND_METRES + COMPOSED_STEP_METRES,
    );
  });

  it('carries a plant no further than its row says, give or take a quarter', () => {
    const near = met(rows([fixtureRow({ seen: 80 })]), GROUND);
    expect(near.plants.length).toBeGreaterThan(300);
    for (let rider = 0; rider < 1_000; rider += 40) {
      const { plants } = composedInView(
        rows([fixtureRow({ seen: 80 })]),
        GROUND,
        rider,
        rider - 60,
        rider + REACH,
      );
      for (const plant of plants) expect(Math.abs(plant.z - rider)).toBeLessThanOrEqual(100);
      expect(new Set(plants.map(({ carried }) => carried)).size).toBeGreaterThan(5);
    }
  });
});

describe('under the rung’s budget — #4833', () => {
  // Close enough planted that every frame has several times what a low rung has room for.
  const dense = (length: number): Composition =>
    fixtureComposition({
      lengthMetres: Math.floor(length),
      covers: [[0, Math.floor(length)]],
      plants: [
        fixtureRow({ to: Math.floor(length), every: 4, seen: 400 }),
        fixtureRow({
          name: 'behind',
          to: Math.floor(length),
          near: 12,
          far: 30,
          every: 3,
          seen: 300,
        }),
      ],
      furniture: [],
    });
  const roads = [
    ['a winding road', windingRoute(1_500)],
    ['a loop', circuitRoute(300)],
  ] as const;

  it.each(
    roads.flatMap(([name, profile]) =>
      [60, 160, 240].map((most) => [name, most, profile] as const),
    ),
  )(
    'brings each plant in once on %s with a budget of %d, and never carries more',
    (_name, most, profile) => {
      const composition = dense(profile.totalDistance);
      const ground = unmappedGround(profile);
      const last = new Map<ScatterItem, number>();
      const all = new Map<number, number>();
      let spent = 0;
      let bound = 0;
      let step = 0;
      for (let at = 0; at < profile.totalDistance; at += COMPOSED_STEP_METRES) {
        step += 1;
        const { plants } = composedInView(composition, ground, at, at - 60, at + REACH, most);
        expect(plants.length).toBeLessThanOrEqual(most);
        all.set(step, plants.length);
        for (const plant of plants) {
          const was = last.get(plant);
          last.set(plant, step);
          // Gone a while is a plant the road has turned from, past its own distance.
          if (was !== undefined && was !== step - 1)
            expect(step - was, `at ${String(at)} m`).toBeGreaterThan(5);
        }
      }
      step = 0;
      for (let at = 0; at < profile.totalDistance; at += COMPOSED_STEP_METRES) {
        step += 1;
        if (composedInView(composition, ground, at, at - 60, at + REACH).plants.length <= most)
          continue;
        bound += 1;
        spent += all.get(step) ?? 0;
      }
      expect(bound).toBeGreaterThan(50);
      expect(spent / bound).toBeGreaterThan(most * 0.75);
    },
  );

  it('fades a plant in from where the budget has room for it, and leaves the rest their row’s own distance', () => {
    const profile = northRoute(3_000, () => 10);
    const composition = dense(3_000);
    const ground = unmappedGround(profile);
    const at = 1_000;
    const few = composedInView(composition, ground, at, at - 60, at + REACH, 60).plants;
    const every = composedInView(composition, ground, at, at - 60, at + REACH).plants;
    const place = ({ x, z }: ScatterItem): string => `${String(x)},${String(z)}`;
    const own = new Map(every.map((plant) => [place(plant), plant.carried ?? Number.NaN]));
    const away = (plant: ScatterItem): number =>
      Math.hypot(
        plant.x - drawnRoadPosition(profile, ground.origin, at).x,
        plant.z - drawnRoadPosition(profile, ground.origin, at).z,
      );
    expect(few.length).toBeGreaterThan(30);
    for (const plant of few) {
      expect(plant.carried).toBeLessThan((own.get(place(plant)) ?? Number.NaN) / 2);
      expect(plant.carried).toBeGreaterThanOrEqual(away(plant) - COMPOSED_STEP_METRES);
    }
  });
});

describe('a frame of a composed ride — #4645', () => {
  function frameAt(rider: number, composition?: Composition, change: Partial<SceneInput> = {}) {
    return sceneFrame({
      profile: PARK.profile,
      origin: PARK.origin,
      state: {
        ...atStartLine(PARK.profile),
        ride: { speed: metresPerSecond(8), distance: metres(rider) },
      },
      scatterItems: 240,
      structureItems: 36,
      worldCorridor: SCENERY.corridor,
      landClass: LAND,
      mappedBuildings: SCENERY.buildings,
      ...(composition === undefined ? {} : { composition }),
      ...change,
    });
  }
  const composed = rows([fixtureRow()], [fixtureLamps()]);
  const natural = (items: readonly ScatterItem[]) =>
    items.filter(({ carried }) => carried === undefined);

  it('draws the rows, and none of the generated trees, shrubs and rocks it covers', () => {
    const before = frameAt(200);
    expect(natural(before.scatter).length).toBeGreaterThan(10);
    expect(before.setOut).toBeUndefined();
    const after = frameAt(200, composed);
    expect(after.scatter.length).toBeGreaterThan(20);
    expect(natural(after.scatter)).toHaveLength(0);
    expect(after.setOut?.length).toBeGreaterThan(5);
    for (const { x, z } of after.scatter) {
      expect(distanceToDrawnRoad(PARK.profile, PARK.origin, x, z, 50)).toBeGreaterThan(HALF_ROAD);
    }
  });

  /** A frame of an unmapped road, or of a town's, with a file that covers it all and without. */
  function roadside(
    profile: RouteProfile,
    rider: number,
    composition?: Composition,
    scatterItems = 240,
  ) {
    return frameAt(rider, composition, {
      scatterItems,
      profile,
      origin: unmappedGround(profile).origin,
      worldCorridor: undefined,
      landClass: undefined,
      mappedBuildings: undefined,
      state: {
        ...atStartLine(profile),
        ride: { speed: metresPerSecond(8), distance: metres(rider) },
      },
    });
  }
  const covering = (profile: RouteProfile) =>
    fixtureComposition({
      lengthMetres: Math.ceil(profile.totalDistance),
      covers: [[0, Math.ceil(profile.totalDistance)]],
      plants: [],
      furniture: [],
    });

  describe('in a film shot that looks back — #4974', () => {
    // More than a rung has room for, and a row let go of by its own distance long before it is behind.
    const planted = rows(
      [fixtureRow({ every: 4 }), fixtureRow({ name: 'low', near: 8, far: 14, every: 8, seen: 60 })],
      [fixtureLamps()],
    );
    const BUILT_BEHIND = 400;
    const BUDGET = 120;
    const film = { behindMetres: BUILT_BEHIND, scatterItems: BUDGET };
    const places = (items: readonly { readonly x: number; readonly z: number }[] = []) =>
      new Map(items.map((item) => [`${String(item.x)},${String(item.z)}`, item]));

    it('keeps every plant and every piece it has drawn, as far as its road is built behind the rider', () => {
      const lost: string[] = [];
      let before: ReturnType<typeof places>[] = [];
      let most = 0;
      let furthest = 0;
      for (let rider = 1_000; rider <= 1_300; rider += 3) {
        const { scatter, setOut } = frameAt(rider, planted, film);
        const now = [places(scatter), places(setOut)];
        before.forEach((held, list) => {
          for (const [place, { z }] of held) {
            // A row's far end is where the road's own is.
            if (z < rider - BUILT_BEHIND + 20) continue;
            if (now[list]?.has(place) !== true)
              lost.push(`list ${String(list)} at ${String(rider)} m`);
          }
        });
        before = now;
        most = Math.max(most, scatter.length);
        furthest = Math.max(furthest, ...scatter.map(({ z }) => rider - z));
      }
      expect(lost).toEqual([]);
      // More than the ride's budget, and from where the shot asks for it.
      expect(most).toBeGreaterThan(1.5 * BUDGET);
      expect(furthest).toBeGreaterThan(BUILT_BEHIND - 30);
    });

    it('draws what is about the rider as the ride does, and the ride as if there were no film', () => {
      const span = [planted, GROUND, 1_000, 600, 1_400, 60] as const;
      const ride = composedInView(...span);
      const kept = composedInView(...span, BUILT_BEHIND);
      expect(ride.plants.length).toBeGreaterThan(50);
      const placed = (plants: readonly ScatterItem[]) =>
        plants.map((plant) => ({ ...plant, carried: undefined }));
      expect(placed(kept.plants.slice(0, ride.plants.length))).toEqual(placed(ride.plants));
      expect(new Set(kept.plants).size).toBe(kept.plants.length);
      expect(kept.plants.length).toBeGreaterThan(100);
      // The ride's again, at the same place: not what was kept for the film.
      expect(composedInView(...span)).toEqual(ride);
    });

    it('has what stands behind the start line of a loop from its first frame', () => {
      const loop = circuitRoute(300);
      const total = loop.totalDistance;
      const ground = unmappedGround(loop);
      const planting = fixtureComposition({
        lengthMetres: Math.floor(total),
        covers: [],
        plants: [fixtureRow({ to: Math.floor(total), every: 6, seen: 60 })],
        furniture: [],
      });
      const { plants } = composedInView(planting, ground, 0, -200, 400, undefined, 200);
      const earlier = composedInView(planting, ground, total - 100, total - 160, total + 300);
      expect(earlier.plants.length).toBeGreaterThan(10);
      const stands = places(plants);
      expect([...places(earlier.plants).keys()].filter((place) => !stands.has(place))).toEqual([]);
      // #4983: whole, those before the start line, and those after it still coming in.
      const behind = plants.filter(({ x, z }) => {
        const near = nearestOnDrawnRoad(loop, ground.origin, x, z, 20);
        return near !== undefined && near.along > total / 2;
      });
      expect(behind.length).toBeGreaterThan(20);
      expect(behind.filter(({ carried }) => carried !== undefined)).toEqual([]);
      expect(plants.some(({ carried }) => carried !== undefined)).toBe(true);
    });

    it('fades a tree in ahead of the rider as the ride does, and holds each one behind them whole — #4983', () => {
      const generated = northRoute(6_000, () => 10);
      // A file's own rows, and a road with none, whose trees the budget lets in late.
      const frames = [
        [
          (change: Partial<SceneInput>) =>
            frameAt(1_200, planted, { scatterItems: BUDGET, ...change }),
          1_200,
        ],
        [
          (change: Partial<SceneInput>) =>
            frameAt(3_000, undefined, {
              profile: generated,
              origin: unmappedGround(generated).origin,
              worldCorridor: undefined,
              landClass: undefined,
              mappedBuildings: undefined,
              scatterItems: 60,
              ...change,
            }),
          3_000,
        ],
      ] as const;
      for (const [frame, rider] of frames) {
        const ridden = frame({}).scatter;
        const filmed = frame({ behindMetres: BUILT_BEHIND }).scatter;
        // Clear of the step a planting is asked by.
        const fading = (items: readonly ScatterItem[], side: 1 | -1) =>
          items
            .filter(({ carried, z }) => carried !== undefined && side * (z - rider) > 5)
            .map(({ x, z, carried }) => [x, z, carried]);
        expect(fading(ridden, 1).length).toBeGreaterThan(5);
        // Generated trees share a budget over all that is in view, and a film's view is longer.
        if (rider === 1_200) {
          expect(fading(filmed, 1)).toEqual(expect.arrayContaining(fading(ridden, 1)));
        }
        expect(fading(filmed, 1).length).toBeGreaterThan(5);
        expect(fading(ridden, -1).length).toBeGreaterThan(0);
        expect(fading(filmed, -1)).toEqual([]);
      }
    });

    it('stands no lamp along a guard rail the rider has passed, drawn or gone — #4983', () => {
      const profile = steepValleyRoute();
      const lamps = fixtureComposition({
        lengthMetres: Math.ceil(profile.totalDistance),
        covers: [],
        plants: [],
        furniture: [fixtureLamps({ to: profile.totalDistance, every: 5, side: 'both', near: 2.2 })],
      });
      const origin = corridorOrigin(profile);
      // Every 50 m: a lamp that shows where a rail has gone stays there, and a frame is dear to build.
      const riders = Array.from(
        { length: Math.floor(profile.totalDistance / 50) },
        (_, at) => at * 50,
      );
      const at = (rider: number, behindMetres?: number) =>
        frameAt(rider, lamps, {
          profile,
          origin,
          worldCorridor: undefined,
          landClass: undefined,
          mappedBuildings: undefined,
          behindMetres,
        });
      // Every rail of the road, as a ride along it draws them.
      const rails = riders.flatMap((rider) => at(rider).guardRails ?? []);
      expect(rails.length).toBeGreaterThan(20);
      let behind = 0;
      for (const rider of riders) {
        for (const piece of at(rider, BUILT_BEHIND).setOut ?? []) {
          const near = nearestOnDrawnRoad(profile, origin, piece.x, piece.z, 20);
          if (near === undefined || near.along > rider - 40) continue;
          // Where the road is built: a shot shows none of what stands past its end.
          if (near.along < rider - BUILT_BEHIND + 3) continue;
          behind += 1;
          expect(
            rails.some(({ x, z }) => Math.hypot(x - piece.x, z - piece.z) < 2.5),
            `a lamp ${(rider - near.along).toFixed(0)} m behind`,
          ).toBe(false);
        }
      }
      expect(behind).toBeGreaterThan(100);
    });

    it('draws a footway as far off as its road is built, and a ride’s no further than it did', () => {
      // The footway is from 1 700 m to 2 000 m.
      expect(frameAt(2_290, planted).footways).toHaveLength(0);
      expect(frameAt(1_450, planted).footways).toHaveLength(0);
      expect(frameAt(1_550, planted).footways.length).toBeGreaterThan(0);
      expect(frameAt(2_290, planted, film).footways.length).toBeGreaterThan(0);
    });
  });

  describe('makes up no village and no farmstead', () => {
    const profile = northRoute(12_000, () => 10);
    const settled = ['building', 'shop-row', 'church', 'barn', 'shed', 'signpost'];
    /** What 58 frames of the road carry. In two halves, a case each, for time (#5173). */
    const ridden = (composition?: Composition) =>
      inParts(function* () {
        const scatter: ScatterItem[] = [];
        let crossroads = 0;
        for (let at = 0; at < 58; at += 1) {
          if (at === 29) yield;
          const frame = roadside(profile, at * 200, composition);
          crossroads += frame.sideRoads.length;
          scatter.push(...frame.scatter);
        }
        const counts = settled.map((kind) => scatter.filter((item) => item.kind === kind).length);
        return { scatter, crossroads, counts };
      });

    describe('but does with no file', () => {
      const ride = ridden();
      it('rides the first half', () => {
        ride.to(1);
      });
      it('houses, shops, church and all', () => {
        const { counts, crossroads } = ride.end();
        expect(Math.min(...counts, crossroads)).toBeGreaterThan(0);
      });
    });

    describe('where a file covers the route', () => {
      const ride = ridden(covering(profile));
      it('rides the first half', () => {
        ride.to(1);
      });
      it('houses, shops, church and all', () => {
        const { counts, crossroads } = ride.end();
        expect({ counts, crossroads }).toEqual({ counts: settled.map(() => 0), crossroads: 0 });
      });
    });

    // The first half covered: a village stands whole or not at all, with its street.
    describe('over the half of a route a file covers, and does over the other', () => {
      const ride = ridden(
        fixtureComposition({
          lengthMetres: 12_000,
          covers: [[0, 6_000]],
          plants: [],
          furniture: [],
        }),
      );
      it('rides the first half', () => {
        ride.to(1);
      });
      it('and to its end', () => {
        const houses = ride.end().scatter.filter(({ kind }) => settled.includes(kind));
        expect(houses.length).toBeGreaterThan(0);
        expect(Math.min(...houses.map(({ z }) => z))).toBeGreaterThan(6_000);
      });
    });
  });

  describe('makes up no hedge, no fence and no field wall — #4876', () => {
    const profile = northRoute(12_000, () => 10);
    const boundaries = ['hedge', 'fence', 'wall'];
    const met = (composition?: Composition) =>
      Array.from({ length: 58 }, (_, at) => at * 200).flatMap((rider) =>
        roadside(profile, rider, composition).scatter.filter(({ kind }) =>
          boundaries.includes(kind),
        ),
      );

    // This road's land grows no field wall; the filter names all three.
    it('but hedges and fences with no file', () => {
      const generated = met();
      for (const kind of ['hedge', 'fence']) {
        expect(generated.filter((item) => item.kind === kind).length, kind).toBeGreaterThan(50);
      }
    });

    it('beside a stretch the file covers', () => {
      expect(met(covering(profile))).toEqual([]);
    });

    // Half the road covered: the other half's are where they were, and only those.
    it('beside the half a file covers, and those of the other', () => {
      const half = fixtureComposition({
        lengthMetres: 12_000,
        covers: [[0, 6_000]],
        plants: [],
        furniture: [],
      });
      const left = met(half);
      expect(left.length).toBeGreaterThan(100);
      expect(Math.min(...left.map(({ z }) => z))).toBeGreaterThanOrEqual(6_000);
    });
  });

  it('makes up none on the ground a ride planned with the file, where its map ends', () => {
    const profile = northRoute(12_000, () => 10);
    const composition = covering(profile);
    const choice = { facadeKit: false, streetNames: false };
    const nowhere = {
      ...PARK.corridor,
      landUse: [],
      buildings: [],
      paths: [],
      covered: () => false,
    };
    const planned = finished(rideScenerySteps(nowhere, profile, { ...choice, composition }));
    const plain = finished(rideScenerySteps(nowhere, profile, choice));
    expect(planned.land.keptOpen?.(1_000, 1_100)).toBe(true);
    expect(plain.land.keptOpen).toBeUndefined();
    // The frame reads the ground its plans are kept against, and makes no other.
    const [lamp] =
      frameAt(200, rows([], [fixtureLamps()]), {
        profile,
        origin: unmappedGround(profile).origin,
        worldCorridor: planned.corridor,
        landClass: planned.land,
        mappedBuildings: planned.buildings,
      }).setOut ?? [];
    expect(lamp).toBeDefined();
  });

  it('lays no city pavement where a file covers the route', () => {
    const city = cityStreetscapeFixture();
    const planned = finished(
      rideScenerySteps(city.corridor, city.profile, { facadeKit: false, streetNames: false }),
    );
    const streets = (composition?: Composition) =>
      frameAt(1_300, composition, {
        profile: city.profile,
        origin: city.origin,
        worldCorridor: planned.corridor,
        landClass: planned.land,
        mappedBuildings: planned.buildings,
        mappedTown: planned.town,
      }).streets.length;
    expect(streets()).toBeGreaterThan(0);
    expect(streets(covering(city.profile))).toBe(0);
  });

  it('stands no lamp and no bench along a guard rail', () => {
    // A loop that drops to a stream twice, ridden on its second lap.
    const dipped = circuitRoute(166, (along) => 30 * Math.abs(Math.sin(along / 166)));
    for (const profile of [steepValleyRoute(), dipped]) {
      let railed = 0;
      let before = 0;
      const start = profile.loop ? profile.totalDistance : 0;
      const lamps = fixtureComposition({
        lengthMetres: Math.ceil(profile.totalDistance),
        covers: [],
        plants: [],
        furniture: [fixtureLamps({ to: profile.totalDistance, every: 5, side: 'both', near: 2.2 })],
      });
      for (let rider = start; rider < start + profile.totalDistance; rider += 40) {
        const frame = roadside(profile, rider, lamps);
        // A box of the rail within a bench's own length of the piece, on its side of the road.
        const along = (piece: { readonly x: number; readonly z: number }) =>
          (frame.guardRails ?? []).some(({ x, z }) => Math.hypot(x - piece.x, z - piece.z) < 2.5);
        railed += frame.guardRails?.length ?? 0;
        expect((frame.setOut ?? []).filter(along)).toEqual([]);
        const ground = unmappedGround(profile);
        before += composedInView(lamps, ground, rider, rider - 50, rider + 120).furniture.filter(
          along,
        ).length;
        expect(frame.setOut?.length).toBeGreaterThan(0);
      }
      expect(railed).toBeGreaterThan(20);
      expect(before).toBeGreaterThan(5);
    }
  });

  // A case a kind, for time (#5173).
  it.each(['lamp-post', 'bench'] as const)(
    'stands a lamp across the road from a guard rail, and no bench there, whose view would be the rail: the %s — #4876',
    (kind) => {
      const profile = steepValleyRoute();
      let across = 0;
      let elsewhere = 0;
      const composition = fixtureComposition({
        lengthMetres: Math.ceil(profile.totalDistance),
        covers: [],
        plants: [],
        furniture: [
          {
            ...fixtureLamps({ to: profile.totalDistance, every: 5, side: 'both', near: 2.2 }),
            kind,
          },
        ],
      });
      for (let rider = 0; rider < profile.totalDistance; rider += 40) {
        const frame = roadside(profile, rider, composition);
        const origin = corridorOrigin(profile);
        const rails = (frame.guardRails ?? []).flatMap(({ x, z }) => {
          const near = nearestOnDrawnRoad(profile, origin, x, z, 20);
          return near === undefined ? [] : [near];
        });
        for (const piece of frame.setOut ?? []) {
          const here = nearestOnDrawnRoad(profile, origin, piece.x, piece.z, 20);
          if (here === undefined) throw new Error('a piece off the road');
          const beside = rails.filter(({ along }) => Math.abs(along - here.along) < 1.5);
          // Behind a rail, nothing: the case above, in the road's own measure.
          expect(beside.filter(({ lateral }) => lateral * here.lateral > 0)).toEqual([]);
          expect(piece.kind).toBe(kind);
          if (beside.length > 0) across += 1;
          else elsewhere += 1;
        }
      }
      if (kind === 'lamp-post') {
        expect(across).toBeGreaterThan(5);
      } else {
        expect(across).toBe(0);
        expect(elsewhere).toBeGreaterThan(20);
      }
    },
  );

  it('stands no marker post and lays no village street where a file covers the route', () => {
    const profile = northRoute(6_000, () => 10);
    const riders = Array.from({ length: 28 }, (_, at) => at * 200);
    const count = (composition?: Composition) => {
      let posts = 0;
      let streets = 0;
      for (const rider of riders) {
        const frame = roadside(profile, rider, composition);
        posts += frame.markerPosts?.length ?? 0;
        streets += frame.streets?.length ?? 0;
      }
      return { posts, streets };
    };
    const generated = count();
    expect(generated.posts).toBeGreaterThan(10);
    expect(generated.streets).toBeGreaterThan(0);
    expect(count(covering(profile))).toEqual({ posts: 0, streets: 0 });
  });

  describe('lays no village street over a stretch a file covers', () => {
    const profile = northRoute(6_000, () => 10);
    const riders = Array.from({ length: 28 }, (_, at) => at * 200);
    const streets = (composition?: Composition) =>
      new Set(
        riders.flatMap((rider) =>
          roadside(profile, rider, composition).streets.map(({ from }) => from),
        ),
      );
    /** The first village the road has with no file: from the first frame that draws one. */
    const village = () => {
      for (const rider of riders) {
        const [first] = roadside(profile, rider).streets;
        if (first !== undefined) return first;
      }
      throw new Error('no village on the road');
    };
    const part = (from: number, to: number) =>
      fixtureComposition({ lengthMetres: 6_000, covers: [[from, to]], plants: [], furniture: [] });

    it('the middle of alone', () => {
      const first = village();
      const middle = Math.round((first.from + first.to) / 2);
      expect(streets(part(middle - 5, middle + 5)).has(first.from)).toBe(false);
    });

    it('but does where it covers up to the village’s ground, or from its end', () => {
      const first = village();
      expect(streets(part(0, Math.floor(first.from) - 2 * PLOT_METRES)).has(first.from)).toBe(true);
      expect(streets(part(Math.ceil(first.to) + 2 * PLOT_METRES, 6_000)).has(first.from)).toBe(
        true,
      );
    });
  });

  it('counts a stretch as covered on any lap, and across the start line', () => {
    const loop = circuitRoute(166);
    const length = loop.totalDistance;
    const start = fixtureComposition({
      lengthMetres: Math.ceil(length),
      covers: [[10, 30]],
      plants: [],
      furniture: [],
    });
    expect(coversAny(start, loop, length - 20, length + 5)).toBe(false);
    expect(coversAny(start, loop, length - 20, length + 60)).toBe(true);
    expect(coversAny(start, loop, 2 * length, 2 * length + 60)).toBe(true);
    expect(coversAny(start, loop, 2 * length + 40, 2 * length + 60)).toBe(false);
  });

  it('covers the last part of a metre a file’s whole length leaves off', () => {
    const loop = circuitRoute(166);
    const total = loop.totalDistance;
    const length = Math.floor(total);
    expect(total).toBeGreaterThan(length);
    const file = (change: RawRow) =>
      fixtureComposition({ lengthMetres: length, plants: [], furniture: [], ...change });
    const whole = file({ covers: [[0, length]] });
    expect(coversAll(whole, loop)).toBe(true);
    expect(coveredBy(whole, loop, (length + total) / 2)).toBe(true);
    // A file that stops short of its own end leaves the end alone.
    const short = file({ covers: [[0, length - 1]] });
    expect(coversAll(short, loop)).toBe(false);
    expect(coveredBy(short, loop, (length + total) / 2)).toBe(false);
    // And one of a route a good deal shorter does not reach this one's end.
    const other = file({ lengthMetres: length - 50, covers: [[0, length - 50]] });
    expect(coversAll(other, loop)).toBe(false);
  });

  it('plants no town’s verge or garden tree where a file covers the route', () => {
    const town = rowTownFixture();
    const planned = finished(
      rideScenerySteps(town.corridor, town.profile, { facadeKit: false, streetNames: false }),
    );
    const trees = (composition?: Composition) =>
      frameAt(1_000, composition, {
        profile: town.profile,
        origin: town.origin,
        worldCorridor: planned.corridor,
        landClass: planned.land,
        mappedBuildings: planned.buildings,
        mappedTown: planned.town,
      }).scatter.filter(({ setting }) => setting === 'garden' || setting === 'street');
    expect(trees().length).toBeGreaterThan(5);
    expect(trees(covering(town.profile))).toHaveLength(0);
  });

  it('reads an unmapped road on the ground its planting was stood on behind the loading screen', () => {
    const profile = northRoute(3_000, () => 10);
    const [lamp] = roadside(profile, 200, composed).setOut ?? [];
    expect(lamp).toBeDefined();
    // The same object, so what was stood for the one ground is what the frame drew.
    const stood = composedInView(composed, unmappedGround(profile), 200, 140, 600).furniture;
    expect(stood.some((piece) => piece === lamp)).toBe(true);
  });

  it('leaves the generated scenery where a file covers part of a route, beside that part alone', () => {
    const part = fixtureComposition({ covers: [[0, 300]], plants: [], furniture: [] });
    const left = natural(frameAt(200, part).scatter).map((item) => beside(item).along);
    expect(left.length).toBeGreaterThan(5);
    expect(Math.min(...left)).toBeGreaterThan(300);
  });

  it('draws no more than the rung’s budget, the nearest first', () => {
    const thick = rows([fixtureRow({ every: 2, far: 40, seen: 400, tall: [3, 4] })]);
    const frame = frameAt(200, thick);
    expect(frame.scatter.length).toBeLessThanOrEqual(240);
    expect(frame.scatter.length).toBeGreaterThan(200);
    const few = frameAt(200, thick, { scatterItems: 60 }).scatter;
    expect(few.length).toBeLessThanOrEqual(60);
    expect(Math.max(...few.map(({ z }) => z))).toBeLessThan(
      Math.max(...frame.scatter.map(({ z }) => z)),
    );
  });

  it('brings no plant back that a frame let go, at the lowest rung’s budget — #4833', () => {
    const profile = windingRoute(1_500);
    const length = Math.ceil(profile.totalDistance);
    const thick = fixtureComposition({
      lengthMetres: length,
      covers: [[0, length]],
      plants: [fixtureRow({ to: length, every: 4, far: 30, seen: 300 })],
      furniture: [],
    });
    const last = new Map<string, number>();
    let full = 0;
    for (let step = 0; step < 300; step += 1) {
      const { scatter } = roadside(profile, 100 + step * 2, thick, 60);
      const plants = scatter.filter(({ kind }) => kind === 'tree-broadleaf');
      expect(plants.length).toBeLessThanOrEqual(60);
      if (plants.length > 40) full += 1;
      for (const { x, z } of plants) {
        const key = `${String(x)},${String(z)}`;
        const gone = step - 1 - (last.get(key) ?? step - 1);
        last.set(key, step);
        if (gone > 0 && gone <= 5) expect.fail(`gone for ${String(gone)} at step ${String(step)}`);
      }
    }
    expect(full).toBeGreaterThan(150);
  });

  it('stands nothing across a street that meets the road', () => {
    const corridor = {
      ...PARK.corridor,
      streets: [
        streetBeside(
          PARK.profile,
          PARK.origin,
          [
            [250, 0],
            [250, 80],
            [250, 200],
          ],
          'residential',
        ),
      ],
    };
    const thick = rows(
      [fixtureRow({ every: 3, far: 30, side: 'right' })],
      [fixtureLamps({ every: 3, near: 4 })],
    );
    const across = (items: readonly { readonly x: number; readonly z: number }[]) =>
      items.filter((item) => Math.abs(beside(item).along - 250) < 3);
    const open = frameAt(200, thick);
    expect(across(open.scatter).length).toBeGreaterThan(0);
    expect(across(open.setOut ?? []).length).toBeGreaterThan(0);
    const joined = finished(
      rideScenerySteps(corridor, PARK.profile, { facadeKit: false, streetNames: false }),
    );
    const frame = frameAt(200, thick, {
      worldCorridor: joined.corridor,
      landClass: joined.land,
      mappedBuildings: joined.buildings,
      mappedTown: joined.town,
    });
    expect(frame.sideRoads.length).toBeGreaterThan(0);
    expect(across(frame.scatter)).toHaveLength(0);
    expect(frame.setOut?.length).toBeGreaterThan(5);
    expect(across(frame.setOut ?? [])).toHaveLength(0);
  });
});
