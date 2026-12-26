// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * #3319's street trees — read back from the placer over streets
 * `streets.ts` §`streetsAt` lays, and through `sceneFrame`, which hands a
 * frame its scenery. Every road and town here is arithmetic: no
 * OpenStreetMap data, and nothing is a real place.
 */

import { describe, expect, it } from 'vitest';

import type { RouteProfile } from '@onyourleft/domain';

import { SIDE_ROAD_WIDTHS, type Junction } from './cross-streets';
import {
  buildingBeside,
  landBeside,
  rectangleBeside,
  streetBeside,
} from './footprint-fixtures-testing';
import { footprintPlans, FOOTPRINT_MAX_VERTICES, mappedTown } from './footprint-buildings';
import { clearOfBillboards } from './billboards';
import { landClassMask, NO_LAND_CLASS } from './land-class';
import { standingOnGround, terrainHeightAt } from './landform';
import { mappedBuildingsOf } from './mapped-buildings';
import { distanceToDrawnRoad, nearestOnDrawnRoad } from './road-grid';
import { hairpinRoute, northRoute, sampledCornerRoute } from './route-fixtures-testing';
import { scatterSeed, type ScatterItem } from './scatter';
import { sceneFrame, sideRoadNaturalMargin } from './scene';
import { SCENERY_PLAN, speciesIn } from './scenery-plan';
import { BUILDING_CLEARANCE_METRES } from './settlements';
import { atStartLine } from './simulation';
import {
  STREET_TREE_BACK_METRES,
  STREET_TREE_DOOR_PATH_METRES,
  STREET_TREE_FURNITURE_METRES,
  STREET_TREE_ROAD_METRES,
  STREET_TREE_SCALE,
  STREET_TREE_SPACING_METRES,
  standsOnPavement,
  streetTreeStand,
  streetTreesAt,
} from './street-trees';
import {
  CITY_PAVEMENT_WIDTH_METRES,
  KERB_LATERAL_METRES,
  PAVEMENT_WIDTH_METRES,
  streetsAt,
  type VillageStreet,
} from './streets';
import { corridorOrigin } from './terrain';
import type { UrbanClass, UrbanClassMap } from './urban-class';
import type { WorldCorridor } from './world-data/corridor';

/** `urban` from `from` to `to` along the route, `unknown` elsewhere. */
function stretch(urban: UrbanClass, from: number, to: number): UrbanClassMap {
  return { classAt: (along) => (along >= from && along < to ? urban : 'unknown') };
}

/** Six kilometres of level, low farmland running due north, as `streets.test.ts` rides. */
const FARMLAND = northRoute(6_000, () => 40);
const origin = corridorOrigin(FARMLAND);
const seed = scatterSeed(FARMLAND);

/** Where an item stands beside the road: its odometer, its signed lateral and its distance. */
function beside(
  profile: RouteProfile,
  item: { readonly x: number; readonly z: number },
): { readonly along: number; readonly lateral: number; readonly distance: number } {
  const near = nearestOnDrawnRoad(profile, corridorOrigin(profile), item.x, item.z, 40);
  if (near === undefined) throw new Error('an item off the road');
  return { along: near.along, lateral: near.lateral, distance: near.distance };
}

/**
 * A city centre's streets from 1 000 m to 2 000 m of {@link FARMLAND}: its
 * pieces alone (`streets.ts` §`VillageStreet.wrappedSite` below nought), not
 * the villages' streets either side, which are planted too and are the next
 * describe's.
 */
function cityStreets(junctions: readonly Junction[] = []): readonly VillageStreet[] {
  return streetsAt(
    FARMLAND,
    origin,
    seed,
    0,
    FARMLAND.totalDistance,
    undefined,
    undefined,
    stretch('city-centre', 1_000, 2_000),
    junctions,
  ).filter((street) => street.wrappedSite < 0);
}

describe('the placer: a town street’s trees — #3319', () => {
  const streets = cityStreets();
  const trees = streetTreesAt(streets, FARMLAND, origin, seed, NO_LAND_CLASS);

  it('plants a town street’s pavement both sides, each a street tree', () => {
    // A kilometre each side in 96 m pieces, five places a piece and side between
    // its six lamp posts, two of them a bench's: three trees a piece and side.
    expect(trees.length).toBeGreaterThan(55);
    const sides = new Set(trees.map((tree) => Math.sign(beside(FARMLAND, tree).lateral)));
    expect(sides).toEqual(new Set([1, -1]));
    for (const tree of trees) {
      expect(tree.kind).toBe('tree-broadleaf');
      expect(tree.setting).toBe('street');
      expect(tree.scale).toBe(STREET_TREE_SCALE);
      const { along } = beside(FARMLAND, tree);
      expect(along).toBeGreaterThan(1_000);
      expect(along).toBeLessThan(2_000);
    }
  });

  it('sets each one back from the kerb on the pavement, a metre in from its back edge', () => {
    for (const tree of trees) {
      expect(beside(FARMLAND, tree).distance).toBeCloseTo(
        KERB_LATERAL_METRES + CITY_PAVEMENT_WIDTH_METRES - STREET_TREE_BACK_METRES,
        2,
      );
    }
  });

  it('spaces them half-way between the lamp posts, and stands none by a piece of furniture', () => {
    const furniture = streets.flatMap((street) => street.furniture);
    const lamps = furniture.filter((piece) => piece.kind === 'lamp-post');
    for (const tree of trees) {
      for (const piece of furniture) {
        expect(Math.hypot(piece.x - tree.x, piece.z - tree.z)).toBeGreaterThanOrEqual(
          STREET_TREE_FURNITURE_METRES,
        );
      }
      // Half-way between two lamp posts on its side: one half a spacing
      // behind it and one half a spacing ahead.
      const side = Math.sign(beside(FARMLAND, tree).lateral);
      const along = beside(FARMLAND, tree).along;
      const mine = lamps
        .filter((lamp) => Math.sign(beside(FARMLAND, lamp).lateral) === side)
        .map((lamp) => beside(FARMLAND, lamp).along - along);
      for (const way of [-1, 1]) {
        expect(
          mine.some((gap) => Math.abs(gap - (way * STREET_TREE_SPACING_METRES) / 2) < 0.25),
          `${String(along)} ${String(way)}`,
        ).toBe(true);
      }
    }
    // Non-vacuity: the benches took some places, and left most.
    expect(furniture.some((piece) => piece.kind === 'bench')).toBe(true);
  });

  it('is the same trees on every ask, and grows the street’s species', () => {
    expect(streetTreesAt(streets, FARMLAND, origin, seed, NO_LAND_CLASS)).toEqual(trees);
    const species = new Set(
      trees.map(
        (tree) =>
          SCENERY_PLAN.street['tree-broadleaf'][
            ((tree.variant % 6) + 6) % 6
          ] as (typeof SCENERY_PLAN.street)['tree-broadleaf'][number],
      ),
    );
    // #4640: the street tree and nothing else, its three shapes in turn.
    expect(species).toEqual(
      new Set(['generated_plane_a', 'generated_plane_b', 'generated_plane_c']),
    );
    expect(speciesIn('street', 'tree-broadleaf').map((each) => each.id)).toEqual(['plane']);
  });

  it('stands none in a side road’s mouth: the pavement is broken there, and a tree a spacing in from it', () => {
    const junction: Junction = {
      along: 1_500,
      source: 'mapped',
      arms: [{ side: 1, angleDegrees: 90, widthClass: 'minor', line: new Float32Array(0) }],
    };
    const mouthed = streetTreesAt(cityStreets([junction]), FARMLAND, origin, seed, NO_LAND_CLASS);
    const right = mouthed.filter((tree) => beside(FARMLAND, tree).lateral > 0);
    // The mouth is half a minor road and a margin each way, and a tree a
    // spacing in from a run's end.
    const reach = SIDE_ROAD_WIDTHS.minor / 2 + STREET_TREE_SPACING_METRES;
    const near = right.filter((tree) => Math.abs(beside(FARMLAND, tree).along - 1_500) < reach);
    expect(near).toEqual([]);
    // CONTROL: the other side runs past it unbroken, and keeps its trees there.
    const left = mouthed.filter((tree) => beside(FARMLAND, tree).lateral < 0);
    expect(
      left.filter((tree) => Math.abs(beside(FARMLAND, tree).along - 1_500) < reach).length,
    ).toBeGreaterThan(0);
  });

  it('stands none within reach of another stretch of the carriageway on a hairpin', () => {
    // Legs 11 m apart: a pavement fits inside the bend, a tree 2.5 m off the kerb does not.
    const hairpin = hairpinRoute(5.5);
    const hairpinOrigin = corridorOrigin(hairpin);
    const hairpinSeed = scatterSeed(hairpin);
    const planted = streetTreesAt(
      streetsAt(
        hairpin,
        hairpinOrigin,
        hairpinSeed,
        0,
        hairpin.totalDistance,
        undefined,
        undefined,
        stretch('city-centre', 0, hairpin.totalDistance),
      ),
      hairpin,
      hairpinOrigin,
      hairpinSeed,
      NO_LAND_CLASS,
    );
    const clear = KERB_LATERAL_METRES + STREET_TREE_ROAD_METRES;
    for (const tree of planted) {
      expect(
        distanceToDrawnRoad(hairpin, hairpinOrigin, tree.x, tree.z, clear),
      ).toBeGreaterThanOrEqual(clear - 1e-6);
    }
    // Non-vacuity: the straights either side are planted.
    expect(planted.length).toBeGreaterThan(0);
  });

  it('stands a city’s trees on its pavement, and a village’s in the verge behind its narrower one', () => {
    // A city's 3.5 m pavement holds a trunk a metre in from its back, 2.5 m
    // from the kerb: past the carriageway's 2 m clearance.
    expect(streetTreeStand(CITY_PAVEMENT_WIDTH_METRES)).toEqual({
      fromKerb: CITY_PAVEMENT_WIDTH_METRES - STREET_TREE_BACK_METRES,
      inVerge: false,
    });
    // A village's 2 m one would put it a metre from the kerb, inside it, so
    // the trunk stands the same metre out past the back edge.
    expect(streetTreeStand(PAVEMENT_WIDTH_METRES)).toEqual({
      fromKerb: PAVEMENT_WIDTH_METRES + STREET_TREE_BACK_METRES,
      inVerge: true,
    });
  });
});

describe('the placer: a town street’s trees round a bend — #3319’s review', () => {
  // A level right-hand bend of 60 m radius from 1 500 m, a quarter-turn: its
  // centreline 94 m long, a walk outside it 7 % longer and inside it 7 % shorter.
  const BEND = sampledCornerRoute(90, 'right', 60);
  const bendOrigin = corridorOrigin(BEND);
  const bendSeed = scatterSeed(BEND);
  const streets = streetsAt(
    BEND,
    bendOrigin,
    bendSeed,
    0,
    BEND.totalDistance,
    undefined,
    undefined,
    stretch('city-centre', 1_200, 1_900),
  ).filter((street) => street.wrappedSite < 0);
  const trees = streetTreesAt(streets, BEND, bendOrigin, bendSeed, NO_LAND_CLASS);
  const lamps = streets
    .flatMap((street) => street.furniture)
    .filter((piece) => piece.kind === 'lamp-post');
  const onTheBend = trees.filter((tree) => {
    const { along } = beside(BEND, tree);
    return along > 1_500 && along < 1_594;
  });

  it('spaces them by the road’s odometer, as the lamp posts are: half-way between two on both sides of the bend', () => {
    for (const tree of onTheBend) {
      const { along, lateral } = beside(BEND, tree);
      const mine = lamps
        .filter((lamp) => Math.sign(beside(BEND, lamp).lateral) === Math.sign(lateral))
        .map((lamp) => beside(BEND, lamp).along - along);
      for (const way of [-1, 1]) {
        expect(
          mine.some((gap) => Math.abs(gap - (way * STREET_TREE_SPACING_METRES) / 2) < 0.5),
          `${along.toFixed(1)} ${String(way)}`,
        ).toBe(true);
      }
    }
    // Non-vacuity: the bend is planted on its inside and its outside, a tree
    // between each pair of lamp posts there but the benches' (three a side).
    const sides = onTheBend.map((tree) => Math.sign(beside(BEND, tree).lateral));
    expect(sides.filter((side) => side === 1).length).toBeGreaterThanOrEqual(3);
    expect(sides.filter((side) => side === -1).length).toBeGreaterThanOrEqual(3);
  });
});

/** The procedural villages' streets along {@link FARMLAND}: no urban class, so every street is a village's. */
function villageStreets(): readonly VillageStreet[] {
  return streetsAt(FARMLAND, origin, seed, 0, FARMLAND.totalDistance);
}

describe('the placer: a village street’s trees — #3319, the owner’s ruling of 2026-12-01', () => {
  const streets = villageStreets();
  const trees = streetTreesAt(streets, FARMLAND, origin, seed, NO_LAND_CLASS);

  it('plants a village street’s pavement both sides, each a street tree in the verge a metre behind it', () => {
    expect(streets.length).toBeGreaterThan(0);
    expect(trees.length).toBeGreaterThan(10);
    const sides = new Set(trees.map((tree) => Math.sign(beside(FARMLAND, tree).lateral)));
    expect(sides).toEqual(new Set([1, -1]));
    for (const tree of trees) {
      expect(tree.kind).toBe('tree-broadleaf');
      expect(tree.setting).toBe('street');
      expect(tree.scale).toBe(STREET_TREE_SCALE);
      expect(beside(FARMLAND, tree).distance).toBeCloseTo(
        KERB_LATERAL_METRES + PAVEMENT_WIDTH_METRES + STREET_TREE_BACK_METRES,
        2,
      );
      const { along } = beside(FARMLAND, tree);
      expect(streets.some((street) => along > street.from && along < street.to)).toBe(true);
    }
  });

  it('stands each one on the verge’s ground, not on the pavement’s top', () => {
    for (const tree of trees) {
      const { along, lateral } = beside(FARMLAND, tree);
      expect(tree.y).toBeCloseTo(
        terrainHeightAt(FARMLAND, origin, seed, along, lateral, NO_LAND_CLASS),
        3,
      );
    }
    // Non-vacuity: the verge is below the pavement's top, which a tree on the
    // walk's height would stand at.
    const walkTop = Math.max(
      ...streets.flatMap((street) => street.walks.map((walk) => walk[1] as number)),
    );
    expect(Math.max(...trees.map((tree) => tree.y))).toBeLessThan(walkTop - 0.1);
  });

  it('spaces them a city’s lamp spacing apart, and stands none by a piece of furniture or across a door path', () => {
    const furniture = streets.flatMap((street) => street.furniture);
    const paths = streets.flatMap((street) => street.doorPaths);
    for (const tree of trees) {
      for (const piece of furniture) {
        expect(Math.hypot(piece.x - tree.x, piece.z - tree.z)).toBeGreaterThanOrEqual(
          STREET_TREE_FURNITURE_METRES,
        );
      }
      for (const { walk } of paths) {
        for (let at = 0; at + 5 < walk.length; at += 3) {
          expect(
            toSegment(
              tree.x,
              tree.z,
              walk[at] as number,
              walk[at + 2] as number,
              walk[at + 3] as number,
              walk[at + 5] as number,
            ),
          ).toBeGreaterThanOrEqual(STREET_TREE_DOOR_PATH_METRES);
        }
      }
    }
    // No two neighbours on one side nearer than a spacing.
    for (const side of [1, -1]) {
      const along = trees
        .map((tree) => beside(FARMLAND, tree))
        .filter((place) => Math.sign(place.lateral) === side)
        .map((place) => place.along)
        .sort((a, b) => a - b);
      for (let at = 1; at < along.length; at += 1) {
        expect((along[at] as number) - (along[at - 1] as number)).toBeGreaterThan(
          STREET_TREE_SPACING_METRES - 0.25,
        );
      }
    }
    // Non-vacuity: the village has front paths for the rule to keep off.
    expect(paths.length).toBeGreaterThan(0);
  });
});

/**
 * A city centre of residential land from 1 000 m to 2 000 m of
 * {@link FARMLAND}, with one mapped building 15 m off the road's line on the
 * right at 1 616 m, where a tree would stand: a frame's street trees must
 * keep off it. A city centre has no procedural lot (`settlements.ts`
 * §`lotsAt` rule 7).
 */
function streetFrame(scatterItems?: number): {
  readonly trees: readonly ScatterItem[];
  readonly plans: ReturnType<typeof footprintPlans>['plans'];
  readonly profile: RouteProfile;
  /** The drawn ground's height under each of {@link trees}, read in the same frame. */
  readonly ground: readonly number[];
} {
  const corridor: WorldCorridor = {
    routeId: 'street-trees',
    origin,
    covered: () => true,
    coveredBoxes: [{ minX: -1_000, maxX: 1_000, minZ: -500, maxZ: 6_500 }],
    landUse: [landBeside(FARMLAND, origin, 'landuse', 'residential', 1_000, 2_000, -120, 120)],
    buildings: [buildingBeside(FARMLAND, origin, [rectangleBeside(1_616, 15, 12, 10)], 9)],
    paths: [],
    // A service road behind the left pavement from 1 650 m to 1 780 m, as near
    // a tree there as its crown reaches: drawn as a side road, never met.
    streets: [
      streetBeside(
        FARMLAND,
        origin,
        [
          [1_650, -9.5],
          [1_780, -9.5],
        ],
        'service',
      ),
    ],
  };
  const land = landClassMask(corridor);
  const { plans } = footprintPlans(corridor, land, FARMLAND, origin, FOOTPRINT_MAX_VERTICES);
  const frame = sceneFrame({
    profile: FARMLAND,
    origin,
    state: atStartLine(FARMLAND),
    riderDistance: 1_550,
    worldCorridor: corridor,
    landClass: land,
    mappedBuildings: mappedBuildingsOf(plans),
    // A city centre by the class handed in, so no frontage is planned from it.
    mappedTown: mappedTown(corridor, plans, stretch('city-centre', 1_000, 2_000)),
    ...(scatterItems === undefined ? {} : { scatterItems }),
  });
  const trees = frame.scatter.filter((item) => item.setting === 'street');
  return {
    trees,
    plans,
    profile: FARMLAND,
    ground: groundUnder(trees, frame.terrain.mesh),
  };
}

/** The drawn ground's height under each of `items`: `landform.ts` §`standingOnGround`'s. */
function groundUnder(
  items: readonly ScatterItem[],
  mesh: Parameters<typeof standingOnGround>[1],
): readonly number[] {
  return standingOnGround(
    items.map((item) => ({ x: item.x, y: Number.NaN, z: item.z })),
    mesh,
  ).map((item) => item.y);
}

/** How far `(x, z)` is from the segment `(ax, az)`–`(bx, bz)`. */
function toSegment(x: number, z: number, ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax;
  const dz = bz - az;
  const span = dx * dx + dz * dz;
  const t = span === 0 ? 0 : Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / span));
  return Math.hypot(x - (ax + dx * t), z - (az + dz * t));
}

/** Whether `tree` stands within its own drawn reach of the outline `ring`. */
function withinReach(tree: ScatterItem, ring: ArrayLike<number>): boolean {
  for (let at = 0; at + 1 < ring.length; at += 2) {
    const next = (at + 2) % ring.length;
    const gap = toSegment(
      tree.x,
      tree.z,
      ring[at] as number,
      ring[at + 1] as number,
      ring[next] as number,
      ring[next + 1] as number,
    );
    if (gap < sideRoadNaturalMargin(tree)) return true;
  }
  return false;
}

describe('a frame’s street trees — #3319, through `sceneFrame`', () => {
  const bare = streetFrame();

  it('carries the town street’s trees among the frame’s scenery, off the carriageway', () => {
    expect(bare.trees.length).toBeGreaterThan(10);
    for (const tree of bare.trees) {
      expect(beside(bare.profile, tree).distance).toBeGreaterThan(
        KERB_LATERAL_METRES + STREET_TREE_ROAD_METRES,
      );
    }
  });

  it('stands none on a mapped building or its driveway, nor within its drawn reach of either', () => {
    const { trees, plans, profile } = bare;
    for (const tree of trees) {
      for (const plan of plans) {
        expect(withinReach(tree, plan.footprint)).toBe(false);
        expect(withinReach(tree, plan.driveway)).toBe(false);
      }
    }
    // Non-vacuity: the building at 1 616 m took the tree in front of it, and
    // the other side kept its own.
    const at1616 = (side: number) =>
      trees.filter(
        (tree) =>
          Math.sign(beside(profile, tree).lateral) === side &&
          Math.abs(beside(profile, tree).along - 1_616) < STREET_TREE_SPACING_METRES / 2,
      );
    expect(at1616(1)).toEqual([]);
    expect(at1616(-1)).toHaveLength(1);
  });

  it('keeps the street trees nearest the rider where the scatter budget binds', () => {
    // On this straight road due north, a tree's distance from the rider at
    // 1 550 m in plan is from its odometer and its lateral.
    const away = (tree: ScatterItem): number => {
      const { along, lateral } = beside(bare.profile, tree);
      return Math.hypot(along - 1_550, lateral);
    };
    const key = (tree: ScatterItem): string => `${tree.x.toFixed(3)},${tree.z.toFixed(3)}`;
    // Three: the frame lists the two trees behind the rider first, and the two
    // nearer ones after them.
    const most = 3;
    const kept = streetFrame(most).trees;
    expect(kept).toHaveLength(most);
    const keptKeys = new Set(kept.map(key));
    const dropped = bare.trees.filter((tree) => !keptKeys.has(key(tree)));
    // Every one kept is one the unbudgeted frame carries.
    expect(dropped).toHaveLength(bare.trees.length - most);
    const farthestKept = Math.max(...kept.map(away));
    for (const tree of dropped) expect(away(tree)).toBeGreaterThanOrEqual(farthestKept - 1e-6);
    // Non-vacuity: the frame's own order is not nearest-first, so a budget
    // that kept the first in it would keep others.
    const first = new Set(bare.trees.slice(0, most).map(key));
    expect([...keptKeys].every((each) => first.has(each))).toBe(false);
  });

  it('stands a city’s trees on its pavement’s top, where its lamp posts stand, not on the ground under it', () => {
    // A level road: the pavement's top is one height, a kerb over the road.
    const lamps = cityStreets()
      .flatMap((street) => street.furniture)
      .filter((piece) => piece.kind === 'lamp-post');
    const top = lamps[0]?.y ?? Number.NaN;
    expect(lamps.every((lamp) => Math.abs(lamp.y - top) < 1e-3)).toBe(true);
    for (const tree of bare.trees) expect(tree.y).toBeCloseTo(top, 3);
    expect(bare.trees.every(standsOnPavement)).toBe(true);
    // Non-vacuity: the drawn ground under them is well below that top.
    expect(Math.max(...bare.ground)).toBeLessThan(top - 0.2);
  });

  it('stands none within its drawn reach of a side road', () => {
    const { trees, profile } = bare;
    const left = (from: number, to: number) =>
      trees.filter((tree) => {
        const { along, lateral } = beside(profile, tree);
        return lateral < 0 && along > from && along < to;
      });
    // The service road at 9.5 m takes the left side's trees beside it.
    expect(left(1_655, 1_775)).toEqual([]);
    // CONTROL: the same side keeps them before it.
    expect(left(1_540, 1_650).length).toBeGreaterThan(0);
  });
});

describe('a frame’s street trees by a billboard — #3319’s review, through `sceneFrame`', () => {
  // A road whose seed puts a billboard on the left at about 715 m, where a
  // city centre's pavement from 400 m to 1 000 m has a tree within a canopy's
  // reach of it (`billboards.ts` §`SCENERY_MARGIN_METRES`).
  const road = northRoute(6_150, () => 40);
  const roadOrigin = corridorOrigin(road);
  const corridor: WorldCorridor = {
    routeId: 'street-trees-billboard',
    origin: roadOrigin,
    covered: () => true,
    coveredBoxes: [{ minX: -1_000, maxX: 1_000, minZ: -500, maxZ: 6_650 }],
    landUse: [landBeside(road, roadOrigin, 'landuse', 'residential', 400, 1_000, -120, 120)],
    buildings: [],
    paths: [],
    streets: [],
  };
  const land = landClassMask(corridor);
  const { plans } = footprintPlans(corridor, land, road, roadOrigin, FOOTPRINT_MAX_VERTICES);
  const frame = sceneFrame({
    profile: road,
    origin: roadOrigin,
    state: atStartLine(road),
    riderDistance: 690,
    worldCorridor: corridor,
    landClass: land,
    mappedBuildings: mappedBuildingsOf(plans),
    mappedTown: mappedTown(corridor, plans, stretch('city-centre', 400, 1_000)),
  });
  const trees = frame.scatter.filter((item) => item.setting === 'street');

  it('stands none within a canopy’s reach of a billboard', () => {
    expect(trees.length).toBeGreaterThan(5);
    expect(clearOfBillboards(trees, frame.billboards)).toEqual(trees);
    // Non-vacuity: the frame has the billboard, and the placer stood a tree
    // of this frame's streets in its reach.
    expect(frame.billboards.length).toBeGreaterThan(0);
    const placed = streetTreesAt(frame.streets, road, roadOrigin, scatterSeed(road), land);
    expect(clearOfBillboards(placed, frame.billboards).length).toBeLessThan(placed.length);
  });
});

/** The kinds `settlements.ts` §`clearOfBuildings` keeps the scenery off. */
const BUILDING_KINDS: ReadonlySet<string> = new Set([
  'building',
  'barn',
  'church',
  'shop-row',
  'shed',
]);

/** The kinds `scatter.ts` grows: the natural scenery. */
const NATURAL_KINDS: ReadonlySet<string> = new Set([
  'tree-broadleaf',
  'tree-conifer',
  'shrub',
  'rock',
  'post',
]);

describe('a frame’s village street trees — #3319, through `sceneFrame`', () => {
  const street = villageStreets()[0];
  if (street === undefined) throw new Error('a village');
  // The rider just short of the village, so its street is in the frame ahead.
  const frame = sceneFrame({
    profile: FARMLAND,
    origin,
    state: atStartLine(FARMLAND),
    riderDistance: street.from - 20,
  });
  const trees = frame.scatter.filter((item) => item.setting === 'street');
  const ground = groundUnder(trees, frame.terrain.mesh);
  const placed = streetTreesAt([street], FARMLAND, origin, seed, NO_LAND_CLASS);

  it('carries the village street’s trees among the frame’s scenery, where the placer stood them', () => {
    // Itself, or with a front path walked to a raised door's steps (#4810).
    expect(frame.streets.map((each) => each.whole ?? each)).toContain(street);
    expect(trees.length).toBeGreaterThan(5);
    const at = new Set(placed.map((tree) => `${tree.x.toFixed(3)},${tree.z.toFixed(3)}`));
    for (const tree of trees) {
      expect(at.has(`${tree.x.toFixed(3)},${tree.z.toFixed(3)}`)).toBe(true);
    }
  });

  it('stands each one on the drawn ground of the verge, below the pavement’s top', () => {
    expect(ground).toHaveLength(trees.length);
    trees.forEach((tree, at) => {
      expect(tree.y).toBeCloseTo(ground[at] as number, 3);
      expect(standsOnPavement(tree)).toBe(false);
    });
    const walkTop = street.walks[0]?.[1] ?? Number.NaN;
    expect(Math.max(...trees.map((tree) => tree.y))).toBeLessThan(walkTop - 0.1);
  });

  it('lists them ahead of the natural scenery, which a belt handed a frame of a higher rung stops in', () => {
    const at = (item: ScatterItem): number => frame.scatter.indexOf(item);
    const natural = frame.scatter.filter(
      (item) => NATURAL_KINDS.has(item.kind) && item.setting !== 'street',
    );
    // Non-vacuity: the village's road has natural scenery either side.
    expect(natural.length).toBeGreaterThan(5);
    const lastTree = Math.max(...trees.map(at));
    for (const item of natural) expect(at(item)).toBeGreaterThan(lastTree);
  });

  it('stands none within a building’s clearance of any of the village’s houses', () => {
    const buildings = frame.scatter.filter((item) => BUILDING_KINDS.has(item.kind));
    expect(buildings.length).toBeGreaterThan(5);
    for (const tree of trees) {
      for (const building of buildings) {
        expect(Math.hypot(tree.x - building.x, tree.z - building.z)).toBeGreaterThanOrEqual(
          BUILDING_CLEARANCE_METRES,
        );
      }
    }
    // Non-vacuity: a house took some of the placer's trees.
    expect(
      placed.some((tree) =>
        buildings.some(
          (building) =>
            Math.hypot(tree.x - building.x, tree.z - building.z) < BUILDING_CLEARANCE_METRES,
        ),
      ),
    ).toBe(true);
  });
});
