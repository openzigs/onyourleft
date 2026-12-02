// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * A mapped town's verge and garden trees — the owner's ruling of 2026-12-02
 * on PR #3578 (#3319) — read back from the placer and through `sceneFrame`,
 * the path the renderer consumes. Every town here is arithmetic
 * (`footprint-fixtures-testing.ts`): no OpenStreetMap data, and nothing is a
 * real place.
 */

import { describe, expect, it } from 'vitest';

import type { RouteProfile } from '@onyourleft/domain';

import { SIDE_ROAD_FADE_METRES, SIDE_ROAD_METRES, SIDE_ROAD_WIDTHS } from './cross-streets';
import {
  buildingBeside,
  landBeside,
  mixedTownFixture,
  rectangleBeside,
  streetBeside,
  unzonedSuburbFixture,
} from './footprint-fixtures-testing';
import {
  footprintPlans,
  FOOTPRINT_MAX_VERTICES,
  mappedTown,
  type FootprintPlan,
} from './footprint-buildings';
import { landClassMask, type LandClassMask } from './land-class';
import { standingOnGround } from './landform';
import { mappedBuildingsOf, type MappedBuildings } from './mapped-buildings';
import { distanceToDrawnRoad, nearestOnDrawnRoad } from './road-grid';
import { scatterSeed, type ScatterItem } from './scatter';
import { sceneFrame, sideRoadNaturalMargin } from './scene';
import { SCENERY_PLAN } from './scenery-plan';
import { SETTLEMENT_MARGIN_METRES } from './settlements';
import { STREET_TREE_ROAD_METRES, STREET_TREE_SCALE } from './street-trees';
import { KERB_LATERAL_METRES, streetsAt } from './streets';
import { atStartLine } from './simulation';
import { drawnRoadFrame, type CorridorOrigin } from './terrain';
import {
  GARDEN_SPOTS,
  GARDEN_TREE_SCALE,
  GARDEN_TREE_SEPARATION_METRES,
  GARDEN_TREE_SHARE,
  GARDEN_WALL_METRES,
  townTreesAt,
  VERGE_HOUSE_METRES,
  VERGE_TREE_FROM_KERB_METRES,
  VERGE_TREE_SPACING_METRES,
} from './town-trees';
import type { UrbanClass, UrbanClassMap } from './urban-class';
import type { WorldCorridor } from './world-data/corridor';

/** `urban` from `from` to `to` along the route, `unknown` elsewhere. */
function stretch(urban: UrbanClass, from: number, to: number): UrbanClassMap {
  return { classAt: (along) => (along >= from && along < to ? urban : 'unknown') };
}

/** A fixture's corridor, read as a ride reads it at the press. */
interface Town {
  readonly profile: RouteProfile;
  readonly origin: CorridorOrigin;
  readonly corridor: WorldCorridor;
  readonly land: LandClassMask;
  readonly plans: readonly FootprintPlan[];
  readonly buildings: MappedBuildings;
  readonly seed: number;
}

function pressed(fixture: {
  readonly profile: RouteProfile;
  readonly origin: CorridorOrigin;
  readonly corridor: WorldCorridor;
}): Town {
  const { profile, origin, corridor } = fixture;
  const land = landClassMask(corridor);
  const { plans } = footprintPlans(corridor, land, profile, origin, FOOTPRINT_MAX_VERTICES);
  return {
    profile,
    origin,
    corridor,
    land,
    plans,
    buildings: mappedBuildingsOf(plans),
    seed: scatterSeed(profile),
  };
}

/** #1581's mixed town: houses in two rows either side, residential land to 1 600 m, commercial after. */
const MIXED = pressed(mixedTownFixture());

/** Where an item stands beside `profile`'s road. */
function beside(
  town: Town,
  item: { readonly x: number; readonly z: number },
): { readonly along: number; readonly lateral: number; readonly distance: number } {
  const near = nearestOnDrawnRoad(town.profile, town.origin, item.x, item.z, 200);
  if (near === undefined) throw new Error('an item off the road');
  return near;
}

/** Every town tree of `town` from `from` to `to`, with `urban`. */
function placed(town: Town, from = 900, to = 2_100, urban?: UrbanClassMap): readonly ScatterItem[] {
  return townTreesAt(
    town.profile,
    town.origin,
    town.seed,
    town.land,
    town.buildings,
    urban,
    from,
    to,
  );
}

/** How far `(x, z)` is from the segment `(ax, az)`–`(bx, bz)`. */
function toSegment(x: number, z: number, ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax;
  const dz = bz - az;
  const span = dx * dx + dz * dz;
  const t = span === 0 ? 0 : Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / span));
  return Math.hypot(x - (ax + dx * t), z - (az + dz * t));
}

/** How far `(x, z)` is from the outline `ring`'s nearest edge. */
function toRing(item: { readonly x: number; readonly z: number }, ring: ArrayLike<number>): number {
  let least = Number.POSITIVE_INFINITY;
  for (let at = 0; at + 1 < ring.length; at += 2) {
    const next = (at + 2) % ring.length;
    least = Math.min(
      least,
      toSegment(
        item.x,
        item.z,
        ring[at] as number,
        ring[at + 1] as number,
        ring[next] as number,
        ring[next + 1] as number,
      ),
    );
  }
  return least;
}

/** Whether `(x, z)` is inside `ring`, by the even-odd rule. */
function inside(
  item: { readonly x: number; readonly z: number },
  ring: ArrayLike<number>,
): boolean {
  let within = false;
  const n = ring.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i, i += 1) {
    const xi = ring[i * 2] as number;
    const zi = ring[i * 2 + 1] as number;
    const xj = ring[j * 2] as number;
    const zj = ring[j * 2 + 1] as number;
    if (zi > item.z !== zj > item.z && item.x < ((xj - xi) * (item.z - zi)) / (zj - zi) + xi) {
      within = !within;
    }
  }
  return within;
}

describe('the placer: a mapped town’s verge trees — PR #3578, the owner’s ruling of 2026-12-02', () => {
  const trees = placed(MIXED).filter((tree) => tree.setting === 'street');

  it('plants the verges of the residential street both sides, each a street tree a village verge tree’s distance out', () => {
    expect(trees.length).toBeGreaterThan(20);
    const sides = new Set(trees.map((tree) => Math.sign(beside(MIXED, tree).lateral)));
    expect(sides).toEqual(new Set([1, -1]));
    for (const tree of trees) {
      expect(tree.kind).toBe('tree-broadleaf');
      expect(tree.scale).toBe(STREET_TREE_SCALE);
      const { along, distance } = beside(MIXED, tree);
      expect(distance).toBeCloseTo(KERB_LATERAL_METRES + VERGE_TREE_FROM_KERB_METRES, 1);
      // On a slot of the odometer, a street tree's spacing apart.
      const slot = along / VERGE_TREE_SPACING_METRES;
      expect(Math.abs(slot - Math.round(slot))).toBeLessThan(0.02);
    }
  });

  it('plants some of the slots, not all: the row is broken', () => {
    // Slots on the residential stretch, 1 000 m to 1 600 m, both sides.
    const along = trees
      .map((tree) => beside(MIXED, tree).along)
      .filter((at) => at >= 1_000 && at < 1_600);
    const slots = (2 * 600) / VERGE_TREE_SPACING_METRES;
    expect(along.length).toBeGreaterThan(slots * 0.25);
    expect(along.length).toBeLessThan(slots * 0.75);
  });

  it('plants none where the road has a pavement: a city centre’s, which its street trees stand on', () => {
    const withCity = placed(MIXED, 900, 2_100, stretch('city-centre', 1_200, 1_400)).filter(
      (tree) => tree.setting === 'street',
    );
    const inCity = (list: readonly ScatterItem[]) =>
      list.filter((tree) => {
        const { along } = beside(MIXED, tree);
        return along >= 1_200 && along < 1_400;
      });
    expect(inCity(withCity)).toEqual([]);
    // CONTROL: with no city centre there, the same stretch's verges are planted.
    expect(inCity(trees).length).toBeGreaterThan(5);
  });

  it('plants none along a verge with no house near it: the high street’s commercial land', () => {
    // The houses stand on residential land to 1 600 m; the shops beyond are
    // on built-up land too, but are not homes.
    const lastHouse = Math.max(
      ...MIXED.plans
        .filter((plan) => plan.frontStep !== undefined)
        .map((plan) => beside(MIXED, plan.centroid).along),
    );
    expect(lastHouse).toBeLessThan(1_620);
    for (const tree of trees) {
      expect(beside(MIXED, tree).along).toBeLessThanOrEqual(lastHouse + VERGE_HOUSE_METRES);
    }
    // CONTROL: the verge there is built-up, so only the house rule refuses it.
    const verge = KERB_LATERAL_METRES + VERGE_TREE_FROM_KERB_METRES;
    for (const along of [1_760, 1_840, 1_920]) {
      const frame = drawnRoadFrame(MIXED.profile, MIXED.origin, along);
      if (frame === undefined) throw new Error('a road');
      for (const side of [1, -1]) {
        const x = frame.x + frame.normalX * verge * side;
        const z = frame.z + frame.normalZ * verge * side;
        expect(MIXED.land.classAt(x, z)).toBe('built-up');
      }
    }
  });

  it('plants none on land that is not built-up, where the natural scenery grows', () => {
    // #1549's suburb: the same kind of houses, on land no land use names.
    const open = pressed(unzonedSuburbFixture());
    expect(open.plans.some((plan) => plan.frontStep !== undefined)).toBe(true);
    expect(placed(open, 900, 2_700)).toEqual([]);
  });
});

describe('the placer: a mapped town’s garden trees — PR #3578, the owner’s ruling of 2026-12-02', () => {
  const trees = placed(MIXED).filter((tree) => tree.setting === 'garden');
  const houses = MIXED.plans.filter((plan) => plan.frontStep !== undefined);

  it('plants a few trees round the houses, each a garden broadleaf', () => {
    expect(trees.length).toBeGreaterThan(40);
    for (const tree of trees) {
      expect(tree.kind).toBe('tree-broadleaf');
      expect(tree.scale).toBe(GARDEN_TREE_SCALE);
    }
    const shapes = new Set(
      trees.map((tree) => SCENERY_PLAN.garden['tree-broadleaf'][((tree.variant % 6) + 6) % 6]),
    );
    expect(shapes.size).toBeGreaterThan(2);
  });

  it('is sparse: fewer than the spots a house has, on the average, and fewer than one a house here', () => {
    // Every house within reach of 900 m to 2 100 m of this straight road.
    expect(trees.length).toBeLessThan(houses.length * GARDEN_SPOTS.length * GARDEN_TREE_SHARE);
    expect(trees.length).toBeLessThan(houses.length);
  });

  it('stands each one in a house’s garden, a margin out from its walls, and none on any building’s ground', () => {
    for (const tree of trees) {
      expect(
        houses.some(
          (plan) =>
            toRing(tree, plan.footprint) < GARDEN_WALL_METRES + 3 &&
            toRing(tree, plan.footprint) >= GARDEN_WALL_METRES - 1e-6,
        ),
      ).toBe(true);
      for (const plan of MIXED.plans) {
        expect(inside(tree, plan.footprint)).toBe(false);
        expect(toRing(tree, plan.footprint)).toBeGreaterThan(SETTLEMENT_MARGIN_METRES);
        if (plan.driveway.length > 0) {
          expect(inside(tree, plan.driveway)).toBe(false);
          expect(toRing(tree, plan.driveway)).toBeGreaterThan(1);
        }
        if (plan.apron.length > 0) expect(inside(tree, plan.apron)).toBe(false);
      }
    }
  });

  it('stands none in the road’s clearance, and none within a trunk’s separation of another', () => {
    const clear = KERB_LATERAL_METRES + STREET_TREE_ROAD_METRES;
    for (const tree of trees) {
      expect(
        distanceToDrawnRoad(MIXED.profile, MIXED.origin, tree.x, tree.z, clear),
      ).toBeGreaterThanOrEqual(clear);
    }
    for (let a = 0; a < trees.length; a += 1) {
      for (let b = a + 1; b < trees.length; b += 1) {
        const one = trees[a] as ScatterItem;
        const two = trees[b] as ScatterItem;
        expect(Math.hypot(one.x - two.x, one.z - two.z)).toBeGreaterThanOrEqual(
          GARDEN_TREE_SEPARATION_METRES,
        );
      }
    }
  });

  it('stands none in the road’s clearance where the houses stand near the road', () => {
    // Houses every 20 m with their fronts 4.5 m from the carriageway's edge:
    // a front garden's spot there would be on the verge or the road.
    const profile = mixedTownFixture().profile;
    const origin = mixedTownFixture().origin;
    const buildings = [];
    for (let along = 1_000; along < 1_400; along += 20) {
      for (const side of [1, -1]) {
        buildings.push(
          buildingBeside(profile, origin, [rectangleBeside(along, side * 12, 10, 8)], 7),
        );
      }
    }
    const near = pressed({
      profile,
      origin,
      corridor: {
        routeId: 'near-road-houses',
        origin,
        covered: () => true,
        coveredBoxes: [{ minX: -1_000, maxX: 1_000, minZ: -500, maxZ: 3_500 }],
        landUse: [landBeside(profile, origin, 'landuse', 'residential', 950, 1_450, -70, 70)],
        buildings,
        paths: [],
        streets: [],
      },
    });
    const garden = placed(near, 900, 1_500).filter((tree) => tree.setting === 'garden');
    expect(garden.length).toBeGreaterThan(5);
    const clear = KERB_LATERAL_METRES + STREET_TREE_ROAD_METRES;
    for (const tree of garden) {
      expect(beside(near, tree).distance).toBeGreaterThanOrEqual(clear);
    }
  });

  it('plants no garden round a building that is not a house: the high street’s shops', () => {
    // Commercial land from 1 600 m: its buildings have no front door of a home.
    expect(
      MIXED.plans.some(
        (plan) => plan.frontStep === undefined && beside(MIXED, plan.centroid).along > 1_700,
      ),
    ).toBe(true);
    for (const tree of trees) expect(beside(MIXED, tree).along).toBeLessThan(1_640);
  });

  it('is the same trees on every ask, whatever stretch a frame asks for', () => {
    const key = (tree: ScatterItem): string => `${tree.x.toFixed(4)},${tree.z.toFixed(4)}`;
    const all = new Set(placed(MIXED).map(key));
    const part = placed(MIXED, 1_250, 1_420);
    expect(part.length).toBeGreaterThan(0);
    for (const tree of part) expect(all.has(key(tree))).toBe(true);
    expect(placed(MIXED)).toEqual(placed(MIXED));
  });
});

/** A frame of `town` with the rider at `rider`. */
function townFrame(
  town: Town,
  rider: number,
  options: { readonly scatterItems?: number; readonly urban?: UrbanClassMap } = {},
): { readonly trees: readonly ScatterItem[]; readonly ground: readonly number[] } {
  const frame = sceneFrame({
    profile: town.profile,
    origin: town.origin,
    state: atStartLine(town.profile),
    riderDistance: rider,
    worldCorridor: town.corridor,
    landClass: town.land,
    mappedBuildings: town.buildings,
    mappedTown: mappedTown(town.corridor, town.plans, options.urban),
    ...(options.scatterItems === undefined ? {} : { scatterItems: options.scatterItems }),
  });
  const trees = frame.scatter.filter(
    (item) => item.setting === 'street' || item.setting === 'garden',
  );
  const ground = standingOnGround(
    trees.map((item) => ({ x: item.x, y: Number.NaN, z: item.z })),
    frame.terrain.mesh,
  ).map((item) => item.y);
  return { trees, ground };
}

describe('a frame’s town trees — PR #3578, through `sceneFrame`', () => {
  const frame = townFrame(MIXED, 1_300);

  it('carries the verge and the garden trees among the frame’s scenery', () => {
    const verge = frame.trees.filter((tree) => tree.setting === 'street');
    const garden = frame.trees.filter((tree) => tree.setting === 'garden');
    expect(verge.length).toBeGreaterThan(10);
    expect(garden.length).toBeGreaterThan(30);
  });

  it('stands none within its drawn reach of a mapped building’s driveway, nor within #1534’s margin of a footprint', () => {
    const drivewayed = MIXED.plans.filter((plan) => plan.driveway.length > 0);
    expect(drivewayed.length).toBeGreaterThan(5);
    for (const tree of frame.trees) {
      for (const plan of MIXED.plans) {
        expect(toRing(tree, plan.footprint)).toBeGreaterThan(SETTLEMENT_MARGIN_METRES);
        if (plan.driveway.length > 0) {
          expect(toRing(tree, plan.driveway)).toBeGreaterThanOrEqual(sideRoadNaturalMargin(tree));
        }
      }
    }
  });

  it('stands each one on the frame’s drawn ground', () => {
    expect(frame.ground).toHaveLength(frame.trees.length);
    frame.trees.forEach((tree, at) => {
      expect(tree.y).toBeCloseTo(frame.ground[at] as number, 3);
    });
  });

  it('keeps the town trees nearest the rider where the scatter budget binds', () => {
    // On this straight road due north, a tree's distance from the rider at
    // 1 300 m in plan is from its odometer and its lateral.
    const away = (tree: ScatterItem): number => {
      const { along, lateral } = beside(MIXED, tree);
      return Math.hypot(along - 1_300, lateral);
    };
    const most = 12;
    const kept = townFrame(MIXED, 1_300, { scatterItems: most }).trees;
    expect(kept).toHaveLength(most);
    const key = (tree: ScatterItem): string => `${tree.x.toFixed(3)},${tree.z.toFixed(3)}`;
    const keptKeys = new Set(kept.map(key));
    const farthestKept = Math.max(...kept.map(away));
    const dropped = frame.trees.filter((tree) => !keptKeys.has(key(tree)));
    expect(dropped).toHaveLength(frame.trees.length - most);
    for (const tree of dropped) expect(away(tree)).toBeGreaterThanOrEqual(farthestKept - 1e-6);
  });

  it('stands no verge tree by a city centre’s pavement, where its street trees stand', () => {
    const urban = stretch('city-centre', 1_250, 1_450);
    const city = townFrame(MIXED, 1_300, { urban });
    const streets = streetsAt(
      MIXED.profile,
      MIXED.origin,
      MIXED.seed,
      1_200,
      1_500,
      undefined,
      MIXED.land,
      urban,
    ).filter((street) => street.wrappedSite < 0);
    const walks = streets.flatMap((street) => street.walks);
    expect(walks.length).toBeGreaterThan(0);
    const verge = city.trees.filter((tree) => tree.setting === 'street');
    // The city's own street trees are among them, on its pavement: those are
    // within a pavement's width of a walk, and every other one is well clear.
    const nearWalk = (tree: ScatterItem): number => {
      let least = Number.POSITIVE_INFINITY;
      for (const walk of walks) {
        for (let at = 0; at + 5 < walk.length; at += 3) {
          least = Math.min(
            least,
            toSegment(
              tree.x,
              tree.z,
              walk[at] as number,
              walk[at + 2] as number,
              walk[at + 3] as number,
              walk[at + 5] as number,
            ),
          );
        }
      }
      return least;
    };
    const vergeInCity = verge.filter((tree) => {
      const { along, distance } = beside(MIXED, tree);
      return (
        along >= 1_250 &&
        along < 1_450 &&
        Math.abs(distance - (KERB_LATERAL_METRES + VERGE_TREE_FROM_KERB_METRES)) < 0.05
      );
    });
    for (const tree of vergeInCity) expect(nearWalk(tree)).toBeGreaterThan(3);
    expect(vergeInCity).toEqual([]);
  });
});

describe('a frame’s town trees by a side road — PR #3578, through `sceneFrame`', () => {
  // A residential street square to the route, out to 70 m on the left, whose
  // first 60 m are drawn as a side road (`cross-streets.ts`): at the left
  // verge tree nearest 1 300 m, which the placer, reading no side road, plants.
  const fixture = mixedTownFixture();
  const leftVerge = placed(MIXED)
    .filter((tree) => tree.setting === 'street' && beside(MIXED, tree).lateral < 0)
    .map((tree) => beside(MIXED, tree).along)
    .sort((a, b) => Math.abs(a - 1_300) - Math.abs(b - 1_300));
  const at = leftVerge[0] ?? Number.NaN;
  const withStreet = pressed({
    ...fixture,
    corridor: {
      ...fixture.corridor,
      streets: [
        streetBeside(
          fixture.profile,
          fixture.origin,
          [
            [at, 0],
            [at, -70],
          ],
          'residential',
        ),
      ],
    },
  });
  const { trees } = townFrame(withStreet, 1_200);
  const byTheRoad = (list: readonly ScatterItem[]) =>
    list.filter((tree) => {
      const { along, lateral } = beside(withStreet, tree);
      // Along the side road's drawn arm, and within its half-width and the tree's reach of its line.
      return (
        lateral < -KERB_LATERAL_METRES &&
        lateral > -(KERB_LATERAL_METRES + SIDE_ROAD_METRES - SIDE_ROAD_FADE_METRES) &&
        Math.abs(along - at) < SIDE_ROAD_WIDTHS.minor / 2 + sideRoadNaturalMargin(tree)
      );
    });

  it('stands none within its drawn reach of the side road', () => {
    expect(Math.abs(at - 1_300)).toBeLessThan(100);
    // Non-vacuity: the placer, which reads no side road, plants a verge tree on its line.
    expect(byTheRoad(placed(withStreet)).some((tree) => tree.setting === 'street')).toBe(true);
    expect(byTheRoad(trees)).toEqual([]);
    // CONTROL: the left verge keeps its trees elsewhere.
    expect(trees.some((tree) => beside(withStreet, tree).lateral < 0)).toBe(true);
  });
});
