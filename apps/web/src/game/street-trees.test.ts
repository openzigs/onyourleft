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
import { landClassMask } from './land-class';
import { mappedBuildingsOf } from './mapped-buildings';
import { distanceToDrawnRoad, nearestOnDrawnRoad } from './road-grid';
import { hairpinRoute, northRoute } from './route-fixtures-testing';
import { scatterSeed, type ScatterItem } from './scatter';
import { sceneFrame, sideRoadNaturalMargin } from './scene';
import { SCENERY_PLAN, speciesIn } from './scenery-plan';
import { atStartLine } from './simulation';
import {
  STREET_TREE_BACK_METRES,
  STREET_TREE_FURNITURE_METRES,
  STREET_TREE_ROAD_METRES,
  STREET_TREE_SCALE,
  STREET_TREE_SPACING_METRES,
  streetTreesAt,
} from './street-trees';
import {
  CITY_PAVEMENT_WIDTH_METRES,
  KERB_LATERAL_METRES,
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

/** A city centre's streets from 1 000 m to 2 000 m of {@link FARMLAND}. */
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
  );
}

describe('the placer: a town street’s trees — #3319', () => {
  const streets = cityStreets();
  const trees = streetTreesAt(streets, FARMLAND, origin);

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
    expect(streetTreesAt(streets, FARMLAND, origin)).toEqual(trees);
    const species = new Set(
      trees.map(
        (tree) =>
          SCENERY_PLAN.street['tree-broadleaf'][
            ((tree.variant % 6) + 6) % 6
          ] as (typeof SCENERY_PLAN.street)['tree-broadleaf'][number],
      ),
    );
    expect(species).toEqual(new Set(['grown_lime', 'generated_hornbeam_a']));
    expect(speciesIn('street', 'tree-broadleaf').map((each) => each.id)).toEqual([
      'lime',
      'hornbeam',
    ]);
  });

  it('stands none in a side road’s mouth: the pavement is broken there, and a tree a spacing in from it', () => {
    const junction: Junction = {
      along: 1_500,
      source: 'mapped',
      arms: [{ side: 1, angleDegrees: 90, widthClass: 'minor', line: new Float32Array(0) }],
    };
    const mouthed = streetTreesAt(cityStreets([junction]), FARMLAND, origin);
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

  it('CONTROL: plants no village street, and no street off a city centre', () => {
    const villages = streetsAt(FARMLAND, origin, seed, 0, FARMLAND.totalDistance);
    expect(villages.length).toBeGreaterThan(0);
    expect(streetTreesAt(villages, FARMLAND, origin)).toEqual([]);
    // The rule is the street's, not its width's: a city's piece filed as a
    // village's site is not planted.
    const piece = streets.find((street) => street.wrappedSite < 0);
    if (piece === undefined) throw new Error('a city piece');
    expect(streetTreesAt([piece], FARMLAND, origin).length).toBeGreaterThan(0);
    expect(streetTreesAt([{ ...piece, wrappedSite: 7 }], FARMLAND, origin)).toEqual([]);
  });
});

/**
 * A city centre of residential land from 1 000 m to 2 000 m of
 * {@link FARMLAND}, with one mapped building 15 m off the road's line on the
 * right at 1 616 m, where a tree would stand: a frame's street trees must
 * keep off it. A city centre has no procedural lot (`settlements.ts`
 * §`lotsAt` rule 7).
 */
function streetFrame(): {
  readonly trees: readonly ScatterItem[];
  readonly plans: ReturnType<typeof footprintPlans>['plans'];
  readonly profile: RouteProfile;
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
  });
  return {
    trees: frame.scatter.filter((item) => item.setting === 'street'),
    plans,
    profile: FARMLAND,
  };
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
