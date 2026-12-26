// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * A mapped town's verge and garden trees — the owner's ruling of 2026-12-02
 * on PR #3578 (#3319) — read back from the placer and through `sceneFrame`,
 * the path the renderer consumes. Every town here is arithmetic
 * (`footprint-fixtures-testing.ts`): no OpenStreetMap data, and nothing is a
 * real place.
 */

import { describe, expect, it } from 'vitest';

import {
  altitudeMetres,
  degreesLatitude,
  degreesLongitude,
  geographicPosition,
  metres,
  routeProfile,
  type RoutePoint,
  type RouteProfile,
} from '@onyourleft/domain';
import { METRES_PER_DEGREE_LATITUDE } from '@onyourleft/map-features';

import {
  SIDE_ROAD_FADE_METRES,
  SIDE_ROAD_METRES,
  SIDE_ROAD_WIDTHS,
  type SideRoad,
} from './cross-streets';
import {
  besideRoad,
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
import { NATURAL_SCATTER_SHARE, scatterSeed, type ScatterItem } from './scatter';
import { sceneFrame, sideRoadNaturalMargin } from './scene';
import { anchorScenery } from './scenery-anchor';
import { SCENERY_PLAN } from './scenery-plan';
import { SETTLEMENT_MARGIN_METRES } from './settlements';
import { STREET_TREE_ROAD_METRES, STREET_TREE_SCALE } from './street-trees';
import { KERB_LATERAL_METRES, streetsAt } from './streets';
import { atStartLine } from './simulation';
import {
  corridorOrigin,
  drawnRoadFrame,
  VIEW_AHEAD_METRES,
  VIEW_BEHIND_METRES,
  type CorridorOrigin,
} from './terrain';
import {
  GARDEN_SHRUB_SCALE,
  GARDEN_SHRUB_SEPARATION_METRES,
  GARDEN_SHRUB_SPREAD_METRES,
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
import { inWater, waterways } from './waterways';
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
  // #4385: the trees among a garden's shrubs, which are tested below.
  const trees = placed(MIXED).filter(
    (tree) => tree.setting === 'garden' && tree.kind === 'tree-broadleaf',
  );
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

  it('is the same trees on every ask, whatever stretch is built first', () => {
    const key = (tree: ScatterItem): string => `${tree.x.toFixed(4)},${tree.z.toFixed(4)}`;
    // Two fresh presses, so neither shares a chunk or a spot with the other
    // or with any case above: one asked a short stretch first, the other the
    // whole town first.
    const partFirst = pressed(mixedTownFixture());
    const part = placed(partFirst, 1_350, 1_360);
    expect(part.length).toBeGreaterThan(0);
    const afterPart = placed(partFirst).map(key).sort();
    const wholeFirst = placed(pressed(mixedTownFixture())).map(key).sort();
    expect(afterPart).toEqual(wholeFirst);
    for (const tree of part) expect(wholeFirst).toContain(key(tree));
    expect(placed(MIXED)).toEqual(placed(MIXED));
  });

  it('keeps what it built when a frame hands an equal frame of reference made afresh', () => {
    // A saved route's frame of reference is made each frame (`terrain.ts`
    // §`corridorOrigin`): equal, never the same object.
    const fresh = pressed(mixedTownFixture());
    const ask = (origin: CorridorOrigin) =>
      townTreesAt(
        fresh.profile,
        origin,
        fresh.seed,
        fresh.land,
        fresh.buildings,
        undefined,
        1_150,
        1_500,
      );
    const first = ask({ ...fresh.origin });
    expect(first.length).toBeGreaterThan(0);
    expect(ask({ ...fresh.origin })).toBe(first);
    // A frame further on reuses every chunk it shares: the same tree objects.
    const on = townTreesAt(
      fresh.profile,
      { ...fresh.origin },
      fresh.seed,
      fresh.land,
      fresh.buildings,
      undefined,
      1_250,
      1_550,
    );
    const shared = on.filter((tree) => first.includes(tree));
    expect(shared.length).toBeGreaterThan(first.length / 2);
    // CONTROL: a different frame of reference is a different world.
    const moved = { ...fresh.origin, elevation: fresh.origin.elevation + 1 };
    expect(ask(moved)).not.toBe(first);
  });
});

describe('the placer: a mapped town’s garden shrubs — #4385', () => {
  const garden = placed(MIXED).filter((item) => item.setting === 'garden');
  const shrubs = garden.filter((item) => item.kind === 'shrub');
  const trees = garden.filter((item) => item.kind === 'tree-broadleaf');
  const houses = MIXED.plans.filter((plan) => plan.frontStep !== undefined);
  /** The house whose centroid is nearest `item`. */
  const ownerOf = (item: ScatterItem): FootprintPlan => {
    let best = houses[0] as FootprintPlan;
    let least = Number.POSITIVE_INFINITY;
    for (const plan of houses) {
      const distance = Math.hypot(item.x - plan.centroid.x, item.z - plan.centroid.z);
      if (distance < least) {
        least = distance;
        best = plan;
      }
    }
    return best;
  };

  it('plants shrubs round the houses as well as trees, each a garden bush', () => {
    expect(shrubs.length).toBeGreaterThan(houses.length * 0.5);
    expect(trees.length + shrubs.length).toBe(garden.length);
    for (const shrub of shrubs) {
      expect(shrub.scale).toBeGreaterThanOrEqual(GARDEN_SHRUB_SCALE[0]);
      expect(shrub.scale).toBeLessThanOrEqual(GARDEN_SHRUB_SCALE[1]);
    }
    const shapes = new Set(
      shrubs.map((shrub) => SCENERY_PLAN.garden.shrub[((shrub.variant % 6) + 6) % 6]),
    );
    expect(shapes.size).toBe(2);
    expect(new Set(shrubs.map((shrub) => shrub.scale.toFixed(3))).size).toBeGreaterThan(10);
  });

  it('gives most houses within reach a tree or a shrub, where trees alone gave three in five', () => {
    // Every house whose road is 950 m to 2 050 m along: the span is 900 m to 2 100 m.
    const within = houses.filter((plan) => {
      const along = beside(MIXED, plan.centroid).along;
      return along >= 950 && along < 2_050;
    });
    expect(within.length).toBeGreaterThan(100);
    const owners = (items: readonly ScatterItem[]) => new Set(items.map(ownerOf));
    const withTree = within.filter((plan) => owners(trees).has(plan)).length;
    const withAny = within.filter((plan) => owners(garden).has(plan)).length;
    // Measured on this fixture: 72 of 123 houses with a tree, 105 with either.
    expect(withTree).toBeLessThan(within.length * 0.65);
    expect(withAny).toBeGreaterThan(within.length * 0.8);
  });

  it('stands each one in a house’s garden, a margin out from its walls, and none on any building’s ground', () => {
    for (const shrub of shrubs) {
      expect(
        houses.some(
          (plan) =>
            toRing(shrub, plan.footprint) < GARDEN_WALL_METRES + GARDEN_SHRUB_SPREAD_METRES + 1 &&
            toRing(shrub, plan.footprint) >= GARDEN_WALL_METRES - 1e-6,
        ),
      ).toBe(true);
      for (const plan of MIXED.plans) {
        expect(inside(shrub, plan.footprint)).toBe(false);
        expect(toRing(shrub, plan.footprint)).toBeGreaterThan(SETTLEMENT_MARGIN_METRES);
        if (plan.driveway.length > 0) {
          expect(inside(shrub, plan.driveway)).toBe(false);
          expect(toRing(shrub, plan.driveway)).toBeGreaterThan(1);
        }
      }
    }
  });

  it('stands none in the road’s clearance, nor within its separation of a tree or another shrub', () => {
    const clear = KERB_LATERAL_METRES + STREET_TREE_ROAD_METRES;
    for (const shrub of shrubs) {
      expect(
        distanceToDrawnRoad(MIXED.profile, MIXED.origin, shrub.x, shrub.z, clear),
      ).toBeGreaterThanOrEqual(clear);
      for (const other of garden) {
        if (other === shrub) continue;
        expect(Math.hypot(other.x - shrub.x, other.z - shrub.z)).toBeGreaterThanOrEqual(
          GARDEN_SHRUB_SEPARATION_METRES,
        );
      }
    }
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

  it('stands each one on the frame’s drawn ground, within 5 cm', () => {
    // To the millimetre until #4907: a tree has one height for the ride now,
    // the drawn ground's as the rider comes up to it (`settled-ground.ts`), and
    // this frame's differs from it by up to 0.02 m, measured.
    expect(frame.ground).toHaveLength(frame.trees.length);
    frame.trees.forEach((tree, at) => {
      expect(Math.abs(tree.y - (frame.ground[at] as number))).toBeLessThan(0.05);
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

/** {@link MIXED} with a mapped stream crossing the road square at `along`, 150 m out each side. */
function withStream(along: number): Town {
  const fixture = mixedTownFixture();
  const { profile, origin } = fixture;
  const [x0, z0] = besideRoad(profile, origin, along, -150);
  const [x1, z1] = besideRoad(profile, origin, along, 150);
  return pressed({
    ...fixture,
    corridor: {
      ...fixture.corridor,
      waterLines: [{ kind: 'stream', line: Float32Array.of(x0, z0, x1, z1) }],
    },
  });
}

/** Whether `tree` stands in `town`'s water or on its banks (`waterways.ts` §`inWater`). */
function wet(town: Town, tree: ScatterItem): boolean {
  const { along, lateral } = beside(town, tree);
  return inWater(waterways(town.profile, town.seed, town.land), town.profile, along, lateral);
}

describe('the placer: no town tree in water — PR #3578’s review', () => {
  // Each stream crosses the road where the dry town plants a tree of the
  // kind it holds, so the refusal is what keeps that tree out of it.
  const dry = placed(MIXED);
  // #4385: a garden's shrubs as its trees.
  const cases = [
    { name: 'verge tree', setting: 'street', kind: 'tree-broadleaf' },
    { name: 'garden tree', setting: 'garden', kind: 'tree-broadleaf' },
    { name: 'garden shrub', setting: 'garden', kind: 'shrub' },
  ] as const;
  type Case = (typeof cases)[number];
  const isCase = (tree: ScatterItem, which: Case): boolean =>
    tree.setting === which.setting && tree.kind === which.kind;
  const nearest = (which: Case): number =>
    dry
      .filter((tree) => isCase(tree, which) && beside(MIXED, tree).along > 1_250)
      .map((tree) => beside(MIXED, tree).along)
      .sort((a, b) => a - b)[0] ?? Number.NaN;

  for (const which of cases) {
    it(`stands no ${which.name} in a stream or on its banks`, () => {
      const at = nearest(which);
      const town = withStream(at);
      // Non-vacuity: the stream is a crossing, and the dry town's tree there is in it, on built-up land.
      expect(waterways(town.profile, town.seed, town.land).crossings.length).toBeGreaterThan(0);
      const drowned = dry.filter(
        (tree) =>
          isCase(tree, which) &&
          wet(town, tree) &&
          town.land.classAt(tree.x, tree.z) === 'built-up',
      );
      expect(drowned.length).toBeGreaterThan(0);
      const trees = placed(town).filter((tree) => isCase(tree, which));
      expect(trees.length).toBeGreaterThan(10);
      expect(trees.filter((tree) => wet(town, tree))).toEqual([]);
    });
  }
});

describe('a frame’s town trees at a low rung — PR #3578’s review, through `sceneFrame`', () => {
  // At the town's edge: the countryside round the rider, the town ahead.
  const planted = (items: readonly ScatterItem[]) =>
    items.filter((item) => item.setting === 'street' || item.setting === 'garden');
  const natural = (items: readonly ScatterItem[]) =>
    items.filter(
      (item) =>
        item.setting !== 'street' &&
        item.setting !== 'garden' &&
        (item.kind === 'tree-broadleaf' ||
          item.kind === 'tree-conifer' ||
          item.kind === 'shrub' ||
          item.kind === 'rock'),
    );
  const frameAt = (scatterItems: number) =>
    sceneFrame({
      profile: MIXED.profile,
      origin: MIXED.origin,
      state: atStartLine(MIXED.profile),
      riderDistance: 850,
      worldCorridor: MIXED.corridor,
      landClass: MIXED.land,
      mappedBuildings: MIXED.buildings,
      mappedTown: mappedTown(MIXED.corridor, MIXED.plans),
      scatterItems,
    }).scatter;

  it('leaves the natural scenery its share of the budget, and the town’s trees the rest', () => {
    // Held in numbers, not through the constant, so a share of nought is red.
    expect(NATURAL_SCATTER_SHARE).toBe(0.5);
    const most = 60;
    const low = frameAt(most);
    expect(planted(low).length + natural(low).length).toBeLessThanOrEqual(most);
    expect(planted(low).length).toBeLessThanOrEqual(30);
    // The countryside keeps its 30, less what its own clearing takes after the budget.
    expect(natural(low).length).toBeGreaterThanOrEqual(25);
    // CONTROL: at the top rung both want more than half of 60, so the share binds at 60.
    const top = frameAt(240);
    expect(planted(top).length).toBeGreaterThan(most / 2);
    expect(natural(top).length).toBeGreaterThan(most / 2);
  });
});

/**
 * A way out of `town`'s road at `junction`, leaving it at `degrees` to its
 * heading for 400 m, as `way-roads.test.ts` writes one: the view from 100 m
 * short of the junction.
 */
function wayOutOf(town: Town, junction: number, degrees: number): RouteProfile {
  const radians = (degrees * Math.PI) / 180;
  const local: (readonly [number, number])[] = [];
  for (let back = 100; back > 0; back -= 10) {
    local.push(besideRoad(town.profile, town.origin, junction - back, 0));
  }
  for (let out = 0; out <= 400 + 1e-9; out += 10) {
    local.push(
      besideRoad(
        town.profile,
        town.origin,
        junction + out * Math.cos(radians),
        out * Math.sin(radians),
      ),
    );
  }
  const perDegreeLongitude =
    METRES_PER_DEGREE_LATITUDE * Math.cos((town.origin.latitude * Math.PI) / 180);
  return routeProfile(
    local.map(([x, z]) => ({
      // `terrain.ts` §`localGroundPosition`, inverted: `x` is metres WEST.
      position: geographicPosition(
        degreesLatitude(town.origin.latitude + z / METRES_PER_DEGREE_LATITUDE),
        degreesLongitude(town.origin.longitude - x / perDegreeLongitude),
      ),
      elevation: altitudeMetres(10),
    })),
    { loop: false },
  );
}

/** Whether `(x, z)` lies within `margin` of one of `roads`' carriageways. */
function onRoads(roads: readonly SideRoad[], x: number, z: number, margin = 0): boolean {
  for (const road of roads) {
    for (let at = 0; at + 3 < road.segments.length; at += 4) {
      const gap = toSegment(
        x,
        z,
        road.segments[at] as number,
        road.segments[at + 1] as number,
        road.segments[at + 2] as number,
        road.segments[at + 3] as number,
      );
      if (gap <= (road.halfWidths[at / 4] as number) + margin) return true;
    }
  }
  return false;
}

describe('a frame’s town trees by a way out of a fork — PR #3578’s review, through `sceneFrame`', () => {
  // A way forking off to the right at 20° crosses the right verge some 18 m
  // past its junction: put the junction there, before a planted verge tree.
  const verge = placed(MIXED)
    .filter(
      (tree) =>
        tree.setting === 'street' &&
        beside(MIXED, tree).lateral > 0 &&
        beside(MIXED, tree).along > 1_300,
    )
    .map((tree) => ({ tree, along: beside(MIXED, tree).along }))
    .sort((a, b) => a.along - b.along)[0];
  if (verge === undefined) throw new Error('a right verge tree');
  const out = KERB_LATERAL_METRES + VERGE_TREE_FROM_KERB_METRES;
  const junction = verge.along - out / Math.tan((20 * Math.PI) / 180);
  const way = wayOutOf(MIXED, junction, 20);
  // As `open-world/road.ts` keys a way's view: where its distance zero is on the ride.
  anchorScenery(way, { seed: MIXED.seed, origin: junction - 100 });
  const start = atStartLine(MIXED.profile);
  const frame = sceneFrame({
    profile: MIXED.profile,
    origin: MIXED.origin,
    state: { ...start, ride: { ...start.ride, distance: metres(junction - 60) } },
    riderDistance: junction - 60,
    worldCorridor: MIXED.corridor,
    landClass: MIXED.land,
    mappedBuildings: MIXED.buildings,
    mappedTown: mappedTown(MIXED.corridor, MIXED.plans),
    waysOut: [{ profile: way, fromMetres: 100 }],
  });

  it('stands none on the way out, nor within its drawn reach of it', () => {
    const ways = frame.sideRoads.filter((road) => road.junction.source === 'street');
    // Non-vacuity: the way is drawn, and over the verge tree the placer plants.
    expect(ways.length).toBeGreaterThan(0);
    expect(onRoads(ways, verge.tree.x, verge.tree.z)).toBe(true);
    const trees = frame.scatter.filter(
      (item) => item.setting === 'street' || item.setting === 'garden',
    );
    expect(trees.length).toBeGreaterThan(10);
    for (const tree of trees) {
      expect(onRoads(ways, tree.x, tree.z, sideRoadNaturalMargin(tree) - 1e-6)).toBe(false);
    }
  });
});

/**
 * A town all the way round a level loop of about `length` metres: a circle, a
 * house every 20 m of it on both sides, all on residential land — #4859.
 */
function loopTown(length: number): Town {
  const latitude = 45;
  const perDegreeLongitude = METRES_PER_DEGREE_LATITUDE * Math.cos((latitude * Math.PI) / 180);
  const radius = length / (2 * Math.PI);
  const steps = Math.round(length / 5);
  const points: RoutePoint[] = [];
  for (let step = 0; step <= steps; step += 1) {
    // The last point is the first one, so the loop closes on itself.
    const angle = ((step % steps) / steps) * Math.PI * 2;
    points.push({
      position: geographicPosition(
        degreesLatitude(latitude + (radius * Math.sin(angle)) / METRES_PER_DEGREE_LATITUDE),
        degreesLongitude((radius * (Math.cos(angle) - 1)) / perDegreeLongitude),
      ),
      elevation: altitudeMetres(10),
    });
  }
  const profile = routeProfile(points, { loop: true });
  const origin = corridorOrigin(profile);
  const buildings = [];
  for (let along = 10; along < profile.totalDistance - 5; along += 20) {
    for (const lateral of [22, -22]) {
      buildings.push(buildingBeside(profile, origin, [rectangleBeside(along, lateral, 9, 9)], 7));
    }
  }
  return pressed({
    profile,
    origin,
    corridor: {
      routeId: 'loop-town',
      origin,
      covered: () => true,
      coveredBoxes: [{ minX: -1_000, maxX: 1_000, minZ: -1_000, maxZ: 1_000 }],
      landUse: [
        {
          layer: 'landuse',
          kind: 'residential',
          rings: [Float32Array.of(-900, -900, 900, -900, 900, 900, -900, 900)],
        },
      ],
      buildings,
      paths: [],
      streets: [],
    },
  });
}

describe('a mapped town’s trees round a loop’s start line — #4859', () => {
  const place = (tree: ScatterItem): string => `${tree.x.toFixed(3)},${tree.z.toFixed(3)}`;
  /** The most a garden's tree or shrub stands along the road from its house, whose stretch it is built with. */
  const FROM_ITS_HOUSE_METRES = 20;

  /** Every tree of the loop, from a span of the whole lap, with where it stands along it. */
  function everyTree(town: Town) {
    return placed(town, 0, town.profile.totalDistance).map((tree) => ({
      tree,
      place: place(tree),
      along: beside(town, tree).along,
    }));
  }

  /** Where along the loop each of `every` stands that is within a frame's reach of `rider` and not handed over. */
  function missing(
    town: Town,
    every: ReturnType<typeof everyTree>,
    rider: number,
  ): readonly number[] {
    const lap = town.profile.totalDistance;
    const from = rider - VIEW_BEHIND_METRES;
    const reach = VIEW_BEHIND_METRES + VIEW_AHEAD_METRES;
    const handed = new Set(placed(town, from, from + reach).map(place));
    return every
      .filter(({ tree, place: at, along }) => {
        const past = (((along - from) % lap) + lap) % lap;
        const edge = tree.setting === 'garden' ? FROM_ITS_HOUSE_METRES : 0;
        return past >= edge && past <= reach - edge && !handed.has(at);
      })
      .map(({ along }) => along);
  }

  // A last stretch of 43 m, and of all but a whole one; and loops the view
  // goes nearly round, back into the stretch it began in, or right round.
  for (const length of [1_043, 1_096, 520, 470, 430]) {
    it(`hands a rider anywhere on a ${String(length)} m loop every tree within the frame’s reach`, () => {
      const town = loopTown(length);
      const lap = town.profile.totalDistance;
      expect(Math.abs(lap - length)).toBeLessThan(2);
      // Non-vacuity: the last, short stretch has trees to miss.
      const last = Math.floor(lap / 100) * 100;
      const every = everyTree(town);
      expect(every.filter(({ along }) => along >= last).length).toBeGreaterThan(1);
      for (let rider = 0; rider < 2 * lap; rider += 7) {
        expect(missing(town, every, rider), `from ${String(rider)} m`).toEqual([]);
      }
    });
  }

  it('hands over the whole loop after a short ask that began and ended in the same stretch', () => {
    const town = loopTown(470);
    const short = placed(town, 110, 150);
    expect(short.length).toBeGreaterThan(0);
    const round = placed(town, 150, 110 + town.profile.totalDistance);
    expect(round.length).toBeGreaterThan(short.length);
    expect(round.map(place).sort()).toEqual(
      everyTree(town)
        .map((each) => each.place)
        .sort(),
    );
  });

  it('draws the last stretch’s trees in every frame of a ride up to it, through `sceneFrame`', () => {
    const town = loopTown(1_043);
    // Its trees, not its shrubs, which a frame draws only near the rider (#4385).
    const lastStretch = (rider: number): readonly string[] =>
      townFrame(town, rider, { scatterItems: 4_000 })
        .trees.filter((tree) => tree.kind === 'tree-broadleaf' && beside(town, tree).along >= 1_000)
        .map(place)
        .sort();
    // In the order they are ridden: a frame is handed the last one's list
    // again while its first and last stretch are the same.
    const first = lastStretch(660);
    expect(first.length).toBeGreaterThan(1);
    for (let rider = 665; rider <= 890; rider += 5) {
      expect(lastStretch(rider), `from ${String(rider)} m`).toEqual(first);
    }
  });
});
