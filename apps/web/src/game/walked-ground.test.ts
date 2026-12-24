// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **`walked-ground.ts`, piece by piece** — #4631. `trees-on-surfaces.test.ts`
 * holds what it is for, on whole rides; this holds each part of it alone, so
 * a red run says which part.
 *
 * - {@link LOW_REACH_METRES} **is the models**: every figure read again off
 *   the shapes the two worlds draw (`tree-reach-testing.ts`), no less than
 *   measured and no more than 5 cm over, with a row for every shape the plan
 *   names and none for a shape it does not.
 * - {@link footwayGround} answers from the corridor what a frame's drawn
 *   ribbons answer from their own triangles.
 * - {@link clearOfWalkedGround} leaves, moves and drops as its header says,
 *   on ground written here: a band of footway beside a straight road.
 */

import { describe, expect, it } from 'vitest';

import { footprintPlans, mappedTown } from './footprint-buildings';
import { footwaysFixture } from './footprint-fixtures-testing';
import { FOLIAGE_SWAY_METRES } from './foliage-light';
import {
  footwayGround,
  NO_FOOTWAY_GROUND,
  type FootwayGround,
  type FootwayPiece,
} from './footway-surfaces';
import { landClassMask, NO_LAND_CLASS } from './land-class';
import { mappedBuildingsOf } from './mapped-buildings';
import { pavementBands } from './people';
import { nearestOnDrawnRoad } from './road-grid';
import { lakeValleyRoute, northRoute, outAndBackRoute } from './route-fixtures-testing';
import { SCATTER_VARIANT_SLOTS, scatterSeed, type ScatterItem } from './scatter';
import {
  drawnScale,
  leanShift,
  SCENERY_PLAN,
  shapeNameFor,
  type ScenerySetting,
} from './scenery-plan';
import { plantedTree } from './street-trees';
import type { VillageStreet } from './streets';
import { corridorOrigin, drawnRoadFrame, ROAD_WIDTH_METRES } from './terrain';
import { reachBelow, type ReachItem } from './tree-reach-testing';
import { censusFrame } from './trees-on-surfaces-testing';
import { urbanClassMap } from './urban-class';
import {
  clearOfWalkedGround,
  distanceToStreetPaving,
  HEAD_HEIGHT_METRES,
  LOW_REACH_HEIGHTS,
  LOW_REACH_METRES,
  lowFoliageReach,
  MOVES_REMEMBERED,
  PLANTED_SHIFT_MOST_METRES,
  PLANTED_SHIFT_STEP_METRES,
  TRUNK_CLEAR_METRES,
  walkedGroundMargin,
  type WalkedGround,
} from './walked-ground';
import { inWater, waterways } from './waterways';

const KINDS = ['tree-broadleaf', 'tree-conifer', 'shrub', 'rock'] as const;

/** Every shape a tree, a shrub or a rock is drawn as, by the name the table keys it, and an item that wears it. */
function shapesDrawn(): Map<string, { item: ReachItem; world: 'stylised' | 'realistic' }> {
  const shapes = new Map<string, { item: ReachItem; world: 'stylised' | 'realistic' }>();
  for (const kind of KINDS) {
    shapes.set(`stylised:${kind}`, { item: { kind, variant: 0 }, world: 'stylised' });
    for (const setting of [undefined, ...(Object.keys(SCENERY_PLAN) as ScenerySetting[])]) {
      for (let variant = 0; variant < SCATTER_VARIANT_SLOTS; variant += 1) {
        const name = shapeNameFor(kind, setting, variant);
        if (shapes.has(name)) continue;
        shapes.set(name, {
          item: { kind, variant, ...(setting === undefined ? {} : { setting }) },
          world: 'realistic',
        });
      }
    }
  }
  return shapes;
}

describe('LOW_REACH_METRES — #4631', () => {
  it('has a row for every shape the two worlds draw, and for no other', () => {
    expect(Object.keys(LOW_REACH_METRES).sort()).toEqual([...shapesDrawn().keys()].sort());
    for (const row of Object.values(LOW_REACH_METRES)) {
      expect(row).toHaveLength(LOW_REACH_HEIGHTS.length);
    }
  });

  it('is each shape’s own outline: no less than measured at any height, and no more than 5 cm over', () => {
    for (const [name, { item, world }] of shapesDrawn()) {
      const row = LOW_REACH_METRES[name] as readonly number[];
      LOW_REACH_HEIGHTS.forEach((height, column) => {
        // "However tall": just under the tallest height the measure keeps.
        const measured = reachBelow(item, world, Number.isFinite(height) ? height : 15.9);
        const held = row[column] as number;
        expect(held, `${name} at ${String(height)} m`).toBeGreaterThanOrEqual(measured - 1e-9);
        expect(held, `${name} at ${String(height)} m`).toBeLessThanOrEqual(measured + 0.05 + 1e-9);
      });
    }
  });

  it('never narrows with height: what is at or below 1 m is at or below 2 m too', () => {
    for (const [name, row] of Object.entries(LOW_REACH_METRES)) {
      for (let column = 1; column < row.length; column += 1) {
        expect(row[column], name).toBeGreaterThanOrEqual(row[column - 1] as number);
      }
    }
  });
});

/** A natural item with no setting: drawn at its `scale` both ways, whatever its place. */
function natural(kind: ScatterItem['kind'], x: number, z: number, scale = 1): ScatterItem {
  return { kind, x, y: 0, z, rotation: 0, scale, variant: 0 };
}

describe('lowFoliageReach and walkedGroundMargin — #4631', () => {
  it('reads a shape at head height up it AS DRAWN: a tree drawn twice as tall is read half as far up', () => {
    // No setting, so the scale is the item's own both ways (`drawnScale`).
    const shape = shapeNameFor('tree-broadleaf', undefined, 0);
    const widest = (column: number): number =>
      Math.max(
        (LOW_REACH_METRES[shape] as readonly number[])[column] as number,
        (LOW_REACH_METRES['stylised:tree-broadleaf'] as readonly number[])[column] as number,
      );
    // At a scale of 1, head height is 2.5 m up the shape: the 2.5 m column.
    expect(lowFoliageReach(natural('tree-broadleaf', 0, 0, 1))).toBeCloseTo(
      widest(LOW_REACH_HEIGHTS.indexOf(HEAD_HEIGHT_METRES)),
      9,
    );
    // At 2.5, it is 1 m up the shape, and that much wider across.
    expect(lowFoliageReach(natural('tree-broadleaf', 0, 0, 2.5))).toBeCloseTo(
      2.5 * widest(LOW_REACH_HEIGHTS.indexOf(1)),
      9,
    );
  });

  it('takes the wider of the two worlds’ shapes: one arrangement draws both', () => {
    const stylised = (LOW_REACH_METRES['stylised:shrub'] as readonly number[])[0] as number;
    const realistic = (
      LOW_REACH_METRES[shapeNameFor('shrub', undefined, 0)] as readonly number[]
    )[0] as number;
    expect(stylised).not.toBe(realistic);
    // A bush drawn 5 times its size: head height is half a metre up the shape.
    expect(lowFoliageReach(natural('shrub', 0, 0, 5))).toBeCloseTo(
      5 * Math.max(stylised, realistic),
      9,
    );
  });

  it('adds how far a lean carries what is at head height, and nothing where a tree stands plumb — #4669', () => {
    // Somewhere a park's tree leans by more than a degree: the lean is seeded by the place.
    const park = (x: number): ScatterItem => ({
      ...natural('tree-broadleaf', x, 40),
      setting: 'park',
    });
    const leaning = Array.from({ length: 40 }, (_, at) => park(at * 7)).find(
      (item) => leanShift(item, HEAD_HEIGHT_METRES) > HEAD_HEIGHT_METRES * Math.sin(Math.PI / 180),
    );
    if (leaning === undefined) throw new Error('no tree of forty leans a degree');
    const plumb: ScatterItem = { ...leaning, setting: 'street' };
    const withNoLean = (item: ScatterItem): number => {
      const drawn = drawnScale(item);
      const across = drawn.across;
      const height = HEAD_HEIGHT_METRES / drawn.up;
      const column = LOW_REACH_HEIGHTS.findIndex((each) => each >= height);
      return (
        across *
        Math.max(
          (
            LOW_REACH_METRES[
              shapeNameFor(item.kind as 'tree-broadleaf', item.setting, 0)
            ] as readonly number[]
          )[column] as number,
          (LOW_REACH_METRES['stylised:tree-broadleaf'] as readonly number[])[column] as number,
        )
      );
    };
    expect(lowFoliageReach(leaning)).toBeCloseTo(
      withNoLean(leaning) + leanShift(leaning, HEAD_HEIGHT_METRES),
      9,
    );
    expect(lowFoliageReach(leaning) - withNoLean(leaning)).toBeGreaterThan(0.04);
    // At most a tree's whole 3° at head height: 13 cm.
    expect(lowFoliageReach(leaning) - withNoLean(leaning)).toBeLessThan(0.131);
    // CONTROL: on a street the same tree stands plumb, and reaches what its shape does.
    expect(leanShift(plumb, HEAD_HEIGHT_METRES)).toBe(0);
    expect(lowFoliageReach(plumb)).toBeCloseTo(withNoLean(plumb), 9);
  });

  it('adds the foliage’s sway, and none for a rock', () => {
    const fir = natural('tree-conifer', 0, 0, 1.2);
    expect(walkedGroundMargin(fir)).toBeCloseTo(lowFoliageReach(fir) + FOLIAGE_SWAY_METRES, 9);
    const rock = natural('rock', 0, 0, 1.2);
    expect(walkedGroundMargin(rock)).toBeCloseTo(lowFoliageReach(rock), 9);
  });

  it('is never less than a trunk’s clearance, however small the item is drawn', () => {
    const sapling = natural('tree-broadleaf', 0, 0, 0.1);
    expect(lowFoliageReach(sapling)).toBeLessThan(TRUNK_CLEAR_METRES);
    expect(walkedGroundMargin(sapling)).toBe(TRUNK_CLEAR_METRES);
  });
});

describe('footwayGround — #4631', () => {
  const fixture = footwaysFixture();
  const land = landClassMask(fixture.corridor);
  const urban = urbanClassMap(fixture.corridor, land, fixture.profile);
  const { plans } = footprintPlans(
    fixture.corridor,
    land,
    fixture.profile,
    fixture.origin,
    undefined,
    urban,
  );
  const input = {
    profile: fixture.profile,
    origin: fixture.origin,
    worldCorridor: fixture.corridor,
    landClass: land,
    mappedBuildings: mappedBuildingsOf(plans),
    mappedTown: mappedTown(fixture.corridor, plans, urban),
  };
  const seed = scatterSeed(fixture.profile);
  const ground = footwayGround(fixture.corridor, fixture.profile, fixture.origin, seed, land);

  /** The ribbons the frames at these distances draw, none twice. */
  function ribbonsDrawn(): FootwayPiece[] {
    const pieces = new Set<FootwayPiece>();
    for (const distance of [1_000, 1_300, 1_800, 2_000]) {
      for (const piece of censusFrame(input, distance).footways) {
        if (piece.kind !== 'crossing') pieces.add(piece);
      }
    }
    return [...pieces];
  }

  it('has ground, and is the same index however often it is asked for', () => {
    expect(ground.any).toBe(true);
    expect(footwayGround(fixture.corridor, fixture.profile, fixture.origin, seed, land)).toBe(
      ground,
    );
  });

  it('is ground wherever a frame draws a ribbon: every vertex of every drawn ribbon is on it or at its edge', () => {
    const pieces = ribbonsDrawn();
    expect(new Set(pieces.map((piece) => piece.kind))).toEqual(
      new Set(['footway', 'cycleway', 'park-path', 'steps']),
    );
    let vertices = 0;
    let furthest = 0;
    for (const piece of pieces) {
      for (let at = 0; at + 2 < piece.positions.length; at += 3) {
        const off = ground.distance(
          piece.positions[at] as number,
          piece.positions[at + 2] as number,
          2,
        );
        furthest = Math.max(furthest, off);
        vertices += 1;
      }
    }
    expect(vertices).toBeGreaterThan(200);
    // A ribbon's vertices are its two edges and, on steps, its treads: none
    // is off the ground the index holds by more than a mitred corner's width.
    expect(furthest).toBeLessThan(0.3);
  });

  it('measures to the nearest ribbon’s EDGE, from the road’s middle beside a sidewalk', () => {
    // The fixture's sidewalks run 6 m out each side from 950 m to 1 550 m, 2 m wide.
    const here = drawnRoadFrame(fixture.profile, fixture.origin, 1_250);
    if (here === undefined) throw new Error('no road at 1 250 m');
    expect(ground.distance(here.x, here.z, 8)).toBeGreaterThan(4.7);
    expect(ground.distance(here.x, here.z, 8)).toBeLessThan(5.3);
    // On the sidewalk's middle: a metre inside its edge.
    const on = ground.distance(here.x + here.normalX * 6, here.z + here.normalZ * 6, 8);
    expect(on).toBeLessThan(-0.7);
    expect(on).toBeGreaterThan(-1.3);
  });

  it('answers Infinity past the reach it was asked to, and where there is no footway', () => {
    const here = drawnRoadFrame(fixture.profile, fixture.origin, 1_250);
    const far = drawnRoadFrame(fixture.profile, fixture.origin, 300);
    if (here === undefined || far === undefined) throw new Error('no road there');
    // Five metres off, asked to three.
    expect(ground.distance(here.x, here.z, 3)).toBe(Number.POSITIVE_INFINITY);
    expect(ground.distance(far.x, far.z, 50)).toBe(Number.POSITIVE_INFINITY);
  });

  it('is no ground at all for a corridor with no path', () => {
    const bare = { ...fixture.corridor, paths: [] };
    const none = footwayGround(bare, fixture.profile, fixture.origin, seed, land);
    expect(none).toBe(NO_FOOTWAY_GROUND);
    expect(none.any).toBe(false);
    expect(none.distance(0, 0, 1_000)).toBe(Number.POSITIVE_INFINITY);
  });
});

/** A straight road north, level, 1 km: the frame of the bands below. */
const ROAD = northRoute(1_000, () => 40);
const ORIGIN = corridorOrigin(ROAD);

/** Where `lateral` metres right of the road's middle is, `along` metres up it. */
function beside(along: number, lateral: number): { x: number; z: number } {
  const here = drawnRoadFrame(ROAD, ORIGIN, along);
  if (here === undefined) throw new Error('no road there');
  return { x: here.x + here.normalX * lateral, z: here.z + here.normalZ * lateral };
}

/** How far right of the road's middle `(x, z)` is. */
function lateralOf(point: { x: number; z: number }): number {
  const near = nearestOnDrawnRoad(ROAD, ORIGIN, point.x, point.z, 200);
  if (near === undefined) throw new Error('nowhere near the road');
  return near.lateral;
}

/** A footway as a band beside {@link ROAD}, the whole road long: from `from` to `to` metres right of its middle. */
function band(from: number, to: number): FootwayGround {
  return {
    any: true,
    distance: (x, z, reach) => {
      const lateral = lateralOf({ x, z });
      const off = Math.max(from - lateral, lateral - to);
      return off < reach ? off : Number.POSITIVE_INFINITY;
    },
  };
}

function walkedBy(footways: FootwayGround, streets: readonly VillageStreet[] = []): WalkedGround {
  return {
    profile: ROAD,
    origin: ORIGIN,
    seed: scatterSeed(ROAD),
    land: NO_LAND_CLASS,
    footways,
    streets,
  };
}

/** A street's tree planted `lateral` metres right of the road, as `street-trees.ts` makes one. */
function planted(along: number, lateral: number, setting: 'street' | 'garden' = 'street') {
  const { x, z } = beside(along, lateral);
  return plantedTree(x, 0, z, 1, setting, 7);
}

describe('clearOfWalkedGround — #4631', () => {
  const sidewalk = walkedBy(band(5, 7));

  it('hands back the very array it was given where nothing stands on anything', () => {
    const items = [
      natural('tree-broadleaf', beside(100, 20).x, beside(100, 20).z),
      natural('shrub', beside(140, -15).x, beside(140, -15).z),
      planted(180, 12),
    ];
    expect(clearOfWalkedGround(items, sidewalk)).toBe(items);
    expect(clearOfWalkedGround(items, walkedBy(NO_FOOTWAY_GROUND))).toBe(items);
  });

  it('leaves out a natural tree, shrub or rock on a footway, and keeps its neighbours in order', () => {
    const before = natural('tree-broadleaf', beside(100, 20).x, beside(100, 20).z);
    const after = natural('rock', beside(300, 25).x, beside(300, 25).z);
    for (const kind of ['tree-broadleaf', 'tree-conifer', 'shrub', 'rock'] as const) {
      const on = natural(kind, beside(200, 6).x, beside(200, 6).z);
      expect(clearOfWalkedGround([before, on, after], sidewalk), kind).toEqual([before, after]);
    }
  });

  it('leaves out one standing off the footway but in leaf over it at head height', () => {
    const fir = natural('tree-conifer', 0, 0, 1.2);
    const margin = walkedGroundMargin(fir);
    expect(margin).toBeGreaterThan(2);
    const inLeafOver = { ...fir, ...beside(200, 7 + margin - 0.1) };
    const clear = { ...fir, ...beside(200, 7 + margin + 0.1) };
    expect(clearOfWalkedGround([inLeafOver, clear], sidewalk)).toEqual([clear]);
  });

  it('touches nothing that is not a tree, a shrub or a rock', () => {
    const items = (['house', 'wall', 'post', 'hedge'] as const).map((kind) =>
      natural(kind as ScatterItem['kind'], beside(200, 6).x, beside(200, 6).z),
    );
    expect(clearOfWalkedGround(items, sidewalk)).toBe(items);
  });

  it('moves a planted tree straight back from the road to the first step clear of the footway', () => {
    for (const [setting, along] of [
      ['street', 200],
      ['garden', 420],
    ] as const) {
      const tree = planted(along, 6, setting);
      const [moved, ...rest] = clearOfWalkedGround([tree], sidewalk);
      expect(rest).toHaveLength(0);
      if (moved === undefined) throw new Error('the planted tree was left out');
      expect(moved).not.toBe(tree);
      // The same tree, somewhere else: nothing of it changed but where it stands.
      expect({ ...moved, x: 0, z: 0 }).toEqual({ ...tree, x: 0, z: 0 });
      expect(Object.keys(moved)).toEqual(Object.keys(tree));
      // Straight back: the same place along the road, further from it.
      const was = nearestOnDrawnRoad(ROAD, ORIGIN, tree.x, tree.z, 200);
      const now = nearestOnDrawnRoad(ROAD, ORIGIN, moved.x, moved.z, 200);
      if (was === undefined || now === undefined) throw new Error('nowhere near the road');
      expect(now.along).toBeCloseTo(was.along, 3);
      const shift = now.lateral - was.lateral;
      expect(shift / PLANTED_SHIFT_STEP_METRES).toBeCloseTo(
        Math.round(shift / PLANTED_SHIFT_STEP_METRES),
        6,
      );
      // Clear of the footway as it is drawn THERE, and one step nearer it was not.
      expect(now.lateral - 7).toBeGreaterThanOrEqual(walkedGroundMargin(moved) - 1e-6);
      const nearer = { ...moved, ...beside(was.along, now.lateral - PLANTED_SHIFT_STEP_METRES) };
      expect(now.lateral - PLANTED_SHIFT_STEP_METRES - 7).toBeLessThan(walkedGroundMargin(nearer));
    }
  });

  it('moves a planted tree on the road’s LEFT further left: back from the road, whichever side', () => {
    const left = walkedBy(band(-7, -5));
    const tree = planted(200, -6);
    const [moved] = clearOfWalkedGround([tree], left);
    if (moved === undefined) throw new Error('the planted tree was left out');
    expect(lateralOf(moved)).toBeLessThan(-7 - TRUNK_CLEAR_METRES + 1e-6);
  });

  it('hands back the same moved tree every time it is asked: where it stands turns on nothing but where it was planted', () => {
    const tree = planted(240, 6);
    const [first] = clearOfWalkedGround([tree], sidewalk);
    // Asked again, and of a copy standing in the same place (`standingOnGround` hands a frame one).
    const [again] = clearOfWalkedGround([tree], sidewalk);
    const [ofACopy] = clearOfWalkedGround([{ ...tree, y: 3 }], sidewalk);
    expect(first).toBeDefined();
    expect(again).toBe(first);
    expect(ofACopy).toBe(first);
  });

  it('remembers no more than MOVES_REMEMBERED moves for a ride’s footways, and works a forgotten one out the same', () => {
    // Its own footways, so nothing another case asked is remembered here.
    const walked = walkedBy(band(5, 7));
    const first = planted(100, 6);
    const [moved] = clearOfWalkedGround([first], walked);
    // One short of the bound more, each planted somewhere else: all remembered still.
    const others = Array.from({ length: MOVES_REMEMBERED - 1 }, (_, index) =>
      planted(100 + (index + 1) * 0.2, 6),
    );
    clearOfWalkedGround(others, walked);
    expect(clearOfWalkedGround([first], walked)[0]).toBe(moved);
    // One more is past the bound: the lot is forgotten, and the first worked out again.
    clearOfWalkedGround([planted(990, 6)], walked);
    const [again] = clearOfWalkedGround([first], walked);
    expect(again).not.toBe(moved);
    expect(again).toEqual(moved);
  });

  it('leaves a planted tree out where there is no clear ground within its reach', () => {
    // A footway from 5 m to 20 m: the furthest move is short of its far edge.
    expect(7 + PLANTED_SHIFT_MOST_METRES).toBeLessThan(20);
    const wide = walkedBy(band(5, 20));
    const before = natural('rock', beside(100, 30).x, beside(100, 30).z);
    expect(clearOfWalkedGround([before, planted(200, 7)], wide)).toEqual([before]);
  });

  it('does not move a planted tree onto different land', () => {
    // Land that changes class a metre and a half behind the footway: every
    // clear step is on the other side of that line.
    const tree = planted(200, 6);
    const line = 8.5;
    const land = {
      ...NO_LAND_CLASS,
      classAt: (x: number, z: number) => (lateralOf({ x, z }) < line ? 'built-up' : 'farmland'),
    } as typeof NO_LAND_CLASS;
    expect(walkedGroundMargin(tree)).toBeGreaterThan(line - 7);
    expect(clearOfWalkedGround([tree], { ...walkedBy(band(5, 7)), land })).toEqual([]);
  });

  it('does not move a planted tree into the water', () => {
    // A lake beside a valley road: find where its water begins, some way out
    // from the road, and lay a footway that ends a metre short of it. The
    // first step clear of that footway is in the lake.
    const valley = lakeValleyRoute();
    const origin = corridorOrigin(valley);
    const seed = scatterSeed(valley);
    const ways = waterways(valley, seed, NO_LAND_CLASS);
    let shore: { along: number; side: 1 | -1; lateral: number } | undefined;
    for (let along = 100; along < valley.totalDistance - 100 && !shore; along += 20) {
      for (const side of [1, -1] as const) {
        if (shore !== undefined) break;
        for (let lateral = 12; lateral < 80; lateral += 0.5) {
          if (!inWater(ways, valley, along, lateral * side)) continue;
          // Water for ten metres on, so no step of a move reaches its far shore.
          if (inWater(ways, valley, along, (lateral + 10) * side)) {
            shore = { along, side, lateral };
          }
          break;
        }
      }
    }
    if (shore === undefined) throw new Error('the valley route has no lake beside the road');
    const { along, side, lateral } = shore;
    const beside = (off: number): { x: number; z: number } => {
      const here = drawnRoadFrame(valley, origin, along);
      if (here === undefined) throw new Error('no road there');
      return { x: here.x + here.normalX * off * side, z: here.z + here.normalZ * off * side };
    };
    const out = (x: number, z: number): number =>
      Math.abs(nearestOnDrawnRoad(valley, origin, x, z, 200)?.lateral ?? Number.NaN);
    const footway = (from: number, to: number): FootwayGround => ({
      any: true,
      distance: (x, z, reach) => {
        const off = Math.max(from - out(x, z), out(x, z) - to);
        return off < reach ? off : Number.POSITIVE_INFINITY;
      },
    });
    const walkedBeside = (footways: FootwayGround): WalkedGround => ({
      profile: valley,
      origin,
      seed,
      land: NO_LAND_CLASS,
      footways,
      streets: [],
    });
    const tree = plantedTree(beside(lateral - 2).x, 0, beside(lateral - 2).z, 1, 'street', 7);
    // Against the shore: left out, not stood in the lake.
    expect(clearOfWalkedGround([tree], walkedBeside(footway(lateral - 3, lateral - 1)))).toEqual(
      [],
    );
    // The control, the same footway four metres nearer the road: moved, onto dry ground.
    const dry = plantedTree(beside(lateral - 6).x, 0, beside(lateral - 6).z, 1, 'street', 7);
    const [moved] = clearOfWalkedGround([dry], walkedBeside(footway(lateral - 7, lateral - 5)));
    if (moved === undefined) throw new Error('the control was left out');
    expect(out(moved.x, moved.z)).toBeLessThan(lateral);
    expect(inWater(ways, valley, along, out(moved.x, moved.z) * side)).toBe(false);
  });

  it('keeps every tree off the ridden road, with no footway and no street at all: the net under the placers', () => {
    const none = walkedBy(NO_FOOTWAY_GROUND);
    const half = ROAD_WIDTH_METRES / 2;
    const onTheRoad = natural('tree-broadleaf', beside(200, 1).x, beside(200, 1).z);
    const plantedOnIt = planted(260, -2);
    const atTheKerb = natural('shrub', 0, 0, 1);
    const low = Math.max(TRUNK_CLEAR_METRES, lowFoliageReach(atTheKerb));
    const tooNear = { ...atTheKerb, ...beside(300, half + low - 0.1) };
    const clear = { ...atTheKerb, ...beside(300, -(half + low + 0.1)) };
    expect(clearOfWalkedGround([onTheRoad, plantedOnIt, tooNear, clear], none)).toEqual([clear]);
  });
});

describe('a street’s pavement and door paths — #4631', () => {
  // A village of the procedural world: the out-and-back has one in view here.
  const profile = outAndBackRoute();
  const origin = corridorOrigin(profile);
  const streets = (() => {
    for (let distance = 0; distance < profile.totalDistance; distance += 100) {
      const found = censusFrame({ profile, origin }, distance).streets;
      if (found.some((street) => street.doorPaths.length > 0)) return found;
    }
    throw new Error('the fixture route has no village street with a door path');
  })();
  const walked: WalkedGround = {
    profile,
    origin,
    seed: scatterSeed(profile),
    land: NO_LAND_CLASS,
    footways: NO_FOOTWAY_GROUND,
    streets,
  };

  /** The middle of the first stretch of the first street's pavement. */
  function onThePavement(): { x: number; z: number } {
    for (const street of streets) {
      const bands = pavementBands(street).segments;
      if (bands.length >= 5) {
        return {
          x: ((bands[0] as number) + (bands[2] as number)) / 2,
          z: ((bands[1] as number) + (bands[3] as number)) / 2,
        };
      }
    }
    throw new Error('no pavement');
  }

  /** The same streets with no door path: what the pavements alone answer. */
  const pavementsAlone = streets.map((street) => ({ ...street, doorPaths: [] }));

  /** A point on a door path two metres and more from every pavement: the path's own ground. */
  function onADoorPath(): { x: number; z: number } {
    for (const street of streets) {
      for (const path of street.doorPaths) {
        const walk = path.walk;
        for (let at = 0; at + 5 < walk.length; at += 3) {
          for (const along of [0.25, 0.5, 0.75, 1]) {
            const x =
              (walk[at] as number) + ((walk[at + 3] as number) - (walk[at] as number)) * along;
            const z =
              (walk[at + 2] as number) +
              ((walk[at + 5] as number) - (walk[at + 2] as number)) * along;
            if (distanceToStreetPaving(pavementsAlone, x, z, 2) === Number.POSITIVE_INFINITY) {
              return { x, z };
            }
          }
        }
      }
    }
    throw new Error('no door path runs two metres from its pavement');
  }

  it('measures nought or less on a pavement and on a door path, and Infinity far from both', () => {
    const pavement = onThePavement();
    const path = onADoorPath();
    expect(distanceToStreetPaving(streets, pavement.x, pavement.z, 5)).toBeLessThanOrEqual(0);
    expect(distanceToStreetPaving(streets, path.x, path.z, 5)).toBeLessThanOrEqual(0);
    expect(distanceToStreetPaving(streets, pavement.x + 5_000, pavement.z, 5)).toBe(
      Number.POSITIVE_INFINITY,
    );
  });

  it('leaves out a tree, a shrub or a rock on a pavement or a door path, a street’s own tree too', () => {
    for (const spot of [onThePavement(), onADoorPath()]) {
      // Clear of the road, so it is the paving that takes it.
      const road = nearestOnDrawnRoad(profile, origin, spot.x, spot.z, 200);
      if (road === undefined) throw new Error('nowhere near the road');
      const shrub = natural('shrub', spot.x, spot.z, 0.5);
      const street = plantedTree(spot.x, 0, spot.z, 1, 'street', 7);
      const far = natural('shrub', spot.x + 5_000, spot.z, 0.5);
      if (Math.abs(road.lateral) - ROAD_WIDTH_METRES / 2 > 2.5) {
        expect(clearOfWalkedGround([shrub, street, far], walked)).toEqual([far]);
      } else {
        expect(clearOfWalkedGround([shrub, far], walked)).toEqual([far]);
      }
    }
  });

  it('holds a street’s own tree off a pavement by its trunk, and a garden’s by all it has in leaf at head height', () => {
    // Find ground a metre and a quarter off the pavement's edge, and clear of the road and the door paths.
    const pavement = onThePavement();
    let spot: { x: number; z: number } | undefined;
    for (let step = 0; step < 6_400 && spot === undefined; step += 1) {
      const x = pavement.x + ((step % 80) - 40) * 0.25;
      const z = pavement.z + (Math.floor(step / 80) - 40) * 0.25;
      const off = distanceToStreetPaving(streets, x, z, 5);
      const road = nearestOnDrawnRoad(profile, origin, x, z, 200);
      // Behind the pavement, not in the gutter: well clear of the carriageway.
      if (off > 1.2 && off < 1.3 && road !== undefined && Math.abs(road.lateral) > 6.2) {
        spot = { x, z };
      }
    }
    if (spot === undefined) throw new Error('no ground beside the pavement');
    const street = plantedTree(spot.x, 0, spot.z, 1, 'street', 7);
    const garden = plantedTree(spot.x, 0, spot.z, 1, 'garden', 7);
    // Both in leaf over the pavement from there: it is the setting that tells them apart.
    expect(walkedGroundMargin(street)).toBeGreaterThan(1.3);
    expect(walkedGroundMargin(garden)).toBeGreaterThan(1.3);
    expect(drawnScale(street).across).toBeGreaterThan(0);
    expect(clearOfWalkedGround([street], walked)).toEqual([street]);
    expect(clearOfWalkedGround([garden], walked)).toEqual([]);
  });
});
