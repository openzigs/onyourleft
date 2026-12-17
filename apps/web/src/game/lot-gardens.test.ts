// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The gardens round a mapped town's procedural lots — #4385 — read back from
 * the placer and through `sceneFrame`, the path the renderer consumes. Every
 * town here is arithmetic: residential land beside a straight road with no
 * footprint mapped, so `settlements.ts` §`lotsAt` builds its houses. No
 * OpenStreetMap data, and nothing is a real place.
 */

import { describe, expect, it } from 'vitest';

import type { RouteProfile } from '@onyourleft/domain';
import type { LandUseFeature } from '@onyourleft/map-features';

import { besideRoad, landBeside } from './footprint-fixtures-testing';
import { footprintPlans, mappedTown } from './footprint-buildings';
import { landClassMask, NO_LAND_CLASS, type LandClassMask } from './land-class';
import { standingOnGround } from './landform';
import {
  GARDEN_FRONTAGE_METRES,
  GARDEN_REACH_AT_SCALE_ONE,
  LOT_FRONT_TREE_REACH_METRES,
  LOT_GARDEN_LEAST_REACH_METRES,
  LOT_SHRUB_SPOTS,
  LOT_TREE_REACH_METRES,
  LOT_TREE_SPOTS,
  lotGardensOf,
} from './lot-gardens';
import { nearestOnDrawnRoad } from './road-grid';
import { levelHairpinRoute, northRoute } from './route-fixtures-testing';
import { scatterSeed, type ScatterItem } from './scatter';
import { GARDEN_SHRUB_BEHIND_METRES, GARDEN_SHRUBS_CARRIED, sceneFrame } from './scene';
import { drawnScale, SCENERY_PLAN } from './scenery-plan';
import {
  BUILDING_CLEARANCE_METRES,
  STRUCTURE_FOOTPRINTS,
  structuresAt,
  type MappedTown,
} from './settlements';
import { atStartLine } from './simulation';
import { STREET_TREE_ROAD_METRES } from './street-trees';
import { KERB_LATERAL_METRES } from './streets';
import { corridorOrigin, type CorridorOrigin } from './terrain';
import {
  GARDEN_SHRUB_SCALE,
  GARDEN_SHRUB_SEPARATION_METRES,
  GARDEN_TREE_SCALE,
  GARDEN_TREE_SEPARATION_METRES,
} from './town-trees';
import { inWater, waterways } from './waterways';
import type { WorldCorridor } from './world-data/corridor';

const ALL = { maxItems: 1_000_000, riderMetres: 0 } as const;

/** A town of lots: residential land from 200 m to 1 800 m, `reach` metres either side. */
interface Town {
  readonly profile: RouteProfile;
  readonly origin: CorridorOrigin;
  readonly seed: number;
  readonly corridor: WorldCorridor;
  readonly land: LandClassMask;
  readonly town: MappedTown;
}

const ROAD = northRoute(2_000, () => 10);

function townOf(
  reach: number,
  waterLines: WorldCorridor['waterLines'] = undefined,
  profile: RouteProfile = ROAD,
  /** In place of the residential land beside the road. */
  landUseOf?: readonly LandUseFeature[],
): Town {
  const origin = corridorOrigin(profile);
  const landUse: readonly LandUseFeature[] = landUseOf ?? [
    landBeside(profile, origin, 'landuse', 'residential', 200, 1_800, -reach, reach),
  ];
  const corridor: WorldCorridor = {
    routeId: 'lot-gardens-fixture',
    origin,
    covered: () => true,
    coveredBoxes: [{ minX: -3_000, maxX: 3_000, minZ: -3_000, maxZ: 3_000 }],
    landUse,
    buildings: [],
    paths: [],
    streets: [],
    ...(waterLines === undefined ? {} : { waterLines }),
  };
  const land = landClassMask(corridor);
  return {
    profile,
    origin,
    seed: scatterSeed(profile),
    corridor,
    land,
    town: mappedTown(corridor, footprintPlans(corridor, land, profile, origin).plans),
  };
}

/** Every structure of `town` from `from` to `to`, lots among them. */
function structuresOf(town: Town, from = 0, to = 2_000): readonly ScatterItem[] {
  return structuresAt(
    town.profile,
    town.origin,
    town.seed,
    from,
    to,
    ALL,
    undefined,
    town.land,
    town.town,
  );
}

/** The lots' houses among `structures`. */
function housesOf(town: Town, structures: readonly ScatterItem[]): readonly ScatterItem[] {
  return structures.filter(
    (item) => item.kind === 'building' && town.land.classAt(item.x, item.z) === 'built-up',
  );
}

function gardensOf(town: Town, structures = structuresOf(town)): readonly ScatterItem[] {
  return lotGardensOf(structures, town.profile, town.origin, town.seed, town.land);
}

/** The house nearest `item`, and how far it is. */
function ownerOf(
  houses: readonly ScatterItem[],
  item: ScatterItem,
): { readonly house: ScatterItem; readonly distance: number } {
  let best = houses[0] as ScatterItem;
  let least = Number.POSITIVE_INFINITY;
  for (const house of houses) {
    const distance = Math.hypot(item.x - house.x, item.z - house.z);
    if (distance < least) {
      least = distance;
      best = house;
    }
  }
  return { house: best, distance: least };
}

const SUBURB = townOf(80);
const SUBURB_BUILT = structuresOf(SUBURB);
const SUBURB_HOUSES = housesOf(SUBURB, SUBURB_BUILT);
const SUBURB_GARDENS = gardensOf(SUBURB, SUBURB_BUILT);

describe('the placer: a lot’s garden — #4385', () => {
  it('plants garden trees and shrubs round the lots, of the garden’s kinds and sizes', () => {
    expect(SUBURB_HOUSES.length).toBeGreaterThan(80);
    const trees = SUBURB_GARDENS.filter((item) => item.kind === 'tree-broadleaf');
    const shrubs = SUBURB_GARDENS.filter((item) => item.kind === 'shrub');
    expect(trees.length).toBeGreaterThan(SUBURB_HOUSES.length * 0.5);
    expect(shrubs.length).toBeGreaterThan(SUBURB_HOUSES.length * 0.8);
    expect(trees.length + shrubs.length).toBe(SUBURB_GARDENS.length);
    for (const item of SUBURB_GARDENS) expect(item.setting).toBe('garden');
    for (const tree of trees) expect(tree.scale).toBe(GARDEN_TREE_SCALE);
    for (const shrub of shrubs) {
      expect(shrub.scale).toBeGreaterThanOrEqual(GARDEN_SHRUB_SCALE[0]);
      expect(shrub.scale).toBeLessThanOrEqual(GARDEN_SHRUB_SCALE[1]);
    }
    const shapes = (items: readonly ScatterItem[], kind: 'tree-broadleaf' | 'shrub') =>
      new Set(items.map((item) => SCENERY_PLAN.garden[kind][((item.variant % 6) + 6) % 6]));
    expect(shapes(trees, 'tree-broadleaf').size).toBeGreaterThan(2);
    expect(shapes(shrubs, 'shrub').size).toBe(2);
  });

  it('gives most lots a tree or a shrub, and is not one garden stamped beside every house', () => {
    const counts = new Map<ScatterItem, { trees: number; shrubs: number }>();
    for (const house of SUBURB_HOUSES) counts.set(house, { trees: 0, shrubs: 0 });
    for (const item of SUBURB_GARDENS) {
      const count = counts.get(ownerOf(SUBURB_HOUSES, item).house);
      if (count === undefined) throw new Error('a garden with no house');
      if (item.kind === 'shrub') count.shrubs += 1;
      else count.trees += 1;
    }
    const planted = [...counts.values()].filter((count) => count.trees + count.shrubs > 0);
    expect(planted.length).toBeGreaterThan(SUBURB_HOUSES.length * 0.85);
    // Below every spot planted, and more than three ways a garden is made up.
    expect(SUBURB_GARDENS.length).toBeLessThan(
      SUBURB_HOUSES.length * (LOT_TREE_SPOTS.length + LOT_SHRUB_SPOTS.length) * 0.7,
    );
    const makeups = new Set([...counts.values()].map((count) => `${count.trees}:${count.shrubs}`));
    expect(makeups.size).toBeGreaterThan(5);
  });

  it('stands each in its own house’s garden, clear of every building the frame holds trees off', () => {
    for (const item of SUBURB_GARDENS) {
      const { distance } = ownerOf(SUBURB_HOUSES, item);
      expect(distance).toBeGreaterThanOrEqual(LOT_GARDEN_LEAST_REACH_METRES - 1e-9);
      expect(distance).toBeLessThanOrEqual(LOT_TREE_REACH_METRES[1] + 1e-9);
      for (const building of SUBURB_BUILT) {
        if (building.kind !== 'building' && building.kind !== 'shop-row') continue;
        expect(Math.hypot(item.x - building.x, item.z - building.z)).toBeGreaterThanOrEqual(
          BUILDING_CLEARANCE_METRES,
        );
      }
    }
  });

  it('plants a front tree at one front corner of about half the lots, where a rider sees it', () => {
    // A front tree is between its house and the road; a back tree is behind the house.
    const lateral = (item: ScatterItem): number =>
      Math.abs(
        nearestOnDrawnRoad(SUBURB.profile, SUBURB.origin, item.x, item.z, 100)?.lateral ??
          Number.NaN,
      );
    const trees = SUBURB_GARDENS.filter((item) => item.kind === 'tree-broadleaf');
    const front = trees.filter(
      (tree) => lateral(tree) < lateral(ownerOf(SUBURB_HOUSES, tree).house),
    );
    expect(front.length).toBeGreaterThan(SUBURB_HOUSES.length * 0.35);
    expect(front.length).toBeLessThan(SUBURB_HOUSES.length * 0.75);
    expect(trees.length - front.length).toBeGreaterThan(SUBURB_HOUSES.length * 0.5);
    for (const tree of front) {
      // Its own house may be the further of the two it stands between.
      const reaches = SUBURB_HOUSES.map((house) => Math.hypot(tree.x - house.x, tree.z - house.z));
      expect(Math.min(...reaches)).toBeLessThanOrEqual(LOT_FRONT_TREE_REACH_METRES[1] + 1e-9);
    }
    // One corner only, the same for every lot: no two stand side by side on a boundary.
    for (const [at, tree] of front.entries()) {
      for (const other of front.slice(at + 1)) {
        expect(Math.hypot(tree.x - other.x, tree.z - other.z)).toBeGreaterThanOrEqual(
          GARDEN_TREE_SEPARATION_METRES,
        );
      }
    }
  });

  it('stands no shrub in the crown of a tree of its own garden', () => {
    let withBoth = 0;
    for (const house of SUBURB_HOUSES) {
      const garden = gardensOf(SUBURB, [house]);
      const trees = garden.filter((item) => item.kind === 'tree-broadleaf');
      const shrubs = garden.filter((item) => item.kind === 'shrub');
      if (trees.length > 0 && shrubs.length > 0) withBoth += 1;
      for (const shrub of shrubs) {
        for (const tree of trees) {
          expect(Math.hypot(shrub.x - tree.x, shrub.z - tree.z)).toBeGreaterThanOrEqual(
            GARDEN_SHRUB_SEPARATION_METRES,
          );
        }
      }
    }
    // Non-vacuity: many gardens have both.
    expect(withBoth).toBeGreaterThan(SUBURB_HOUSES.length * 0.4);
  });

  it('stands none in the road’s clearance, of any stretch of it', () => {
    // Two legs 32 m apart, residential land over both: a lot between them
    // stands 16 m from each, and its back garden reaches the other leg.
    const hairpin = levelHairpinRoute(16, 800);
    const origin = corridorOrigin(hairpin);
    const square: LandUseFeature = {
      layer: 'landuse',
      kind: 'residential',
      rings: [Float32Array.of(-2_000, -2_000, 2_000, -2_000, 2_000, 2_000, -2_000, 2_000)],
    };
    const town = townOf(0, undefined, hairpin, [square]);
    expect(town.origin).toStrictEqual(origin);
    const built = structuresOf(town, 0, hairpin.totalDistance);
    const houses = housesOf(town, built);
    expect(houses.length).toBeGreaterThan(40);
    const gardens = gardensOf(town, built);
    expect(gardens.length).toBeGreaterThan(houses.length);
    const clear = KERB_LATERAL_METRES + STREET_TREE_ROAD_METRES;
    for (const item of gardens) {
      const near = nearestOnDrawnRoad(town.profile, town.origin, item.x, item.z, 100);
      expect(near?.distance ?? Number.POSITIVE_INFINITY).toBeGreaterThanOrEqual(clear);
    }
  });

  it('plants none off built-up land: a lot at the town’s edge has the fields behind it', () => {
    // Residential 25 m either side: every lot stands, and every back-garden tree's spot is beyond it.
    const edge = townOf(25);
    const built = structuresOf(edge);
    const houses = housesOf(edge, built);
    expect(houses.length).toBeGreaterThan(SUBURB_HOUSES.length * 0.9);
    const gardens = gardensOf(edge, built);
    expect(gardens.length).toBeGreaterThan(houses.length * 0.5);
    for (const item of gardens) expect(edge.land.classAt(item.x, item.z)).toBe('built-up');
    // CONTROL: the same lots on wider land plant their back gardens' trees there.
    const beyond = SUBURB_GARDENS.filter(
      (item) => edge.land.classAt(item.x, item.z) !== 'built-up',
    );
    expect(beyond.filter((item) => item.kind === 'tree-broadleaf').length).toBeGreaterThan(20);
  });

  it('stands none in a stream or on its banks', () => {
    const wet = (town: Town, item: ScatterItem): boolean => {
      const near = nearestOnDrawnRoad(town.profile, town.origin, item.x, item.z, 100);
      if (near === undefined) throw new Error('an item off the road');
      return inWater(
        waterways(town.profile, town.seed, town.land),
        town.profile,
        near.along,
        near.lateral,
      );
    };
    // A stream across the road beside a planted garden, square to it.
    const at = 1_000;
    const [x0, z0] = besideRoad(ROAD, SUBURB.origin, at, -150);
    const [x1, z1] = besideRoad(ROAD, SUBURB.origin, at, 150);
    const stream = townOf(80, [{ kind: 'stream', line: Float32Array.of(x0, z0, x1, z1) }]);
    expect(waterways(stream.profile, stream.seed, stream.land).crossings.length).toBeGreaterThan(0);
    // Non-vacuity: the dry town's gardens there stand in it, and so would the
    // same lots' gardens beside it: the houses either side of it still stand.
    const built = structuresOf(stream);
    const drowned = SUBURB_GARDENS.filter(
      (item) => wet(stream, item) && stream.land.classAt(item.x, item.z) === 'built-up',
    );
    expect(drowned.length).toBeGreaterThan(0);
    const gardens = gardensOf(stream, built);
    expect(gardens.length).toBeGreaterThan(50);
    expect(gardens.filter((item) => wet(stream, item))).toEqual([]);
  });

  it('is the same garden on every ask, and hands back the items it built', () => {
    // Asked twice in a row, as frame after frame asks: the same items.
    const first = gardensOf(SUBURB, structuresOf(SUBURB));
    const again = gardensOf(SUBURB, structuresOf(SUBURB));
    expect(again).toHaveLength(first.length);
    again.forEach((item, at) => expect(item).toBe(first[at]));
    // A stretch asks for some of the same lots, and is handed the same items.
    const part = gardensOf(SUBURB, structuresOf(SUBURB, 900, 1_100));
    expect(part.length).toBeGreaterThan(0);
    for (const item of part) expect(first).toContain(item);
    // CONTROL: a fresh town of the same road is the same garden, built afresh.
    const fresh = townOf(
      80,
      undefined,
      northRoute(2_000, () => 10),
    );
    const key = (item: ScatterItem): string =>
      `${item.x.toFixed(4)},${item.z.toFixed(4)},${item.kind}`;
    expect(gardensOf(fresh).map(key)).toEqual(SUBURB_GARDENS.map(key));
  });

  it('plants nothing round a house that is not a lot: a procedural village’s, where no map was read', () => {
    const village = structuresAt(ROAD, SUBURB.origin, SUBURB.seed, 0, 2_000, ALL);
    // Non-vacuity: this road's procedural world builds houses.
    expect(village.some((item) => item.kind === 'building')).toBe(true);
    expect(lotGardensOf(village, ROAD, SUBURB.origin, SUBURB.seed, NO_LAND_CLASS)).toEqual([]);
    // Nor round them on a ride with map data: a village's ground is never built-up.
    expect(lotGardensOf(village, ROAD, SUBURB.origin, SUBURB.seed, townOf(0.5).land)).toEqual([]);
  });
});

/** A frame of `town` with the rider at `rider`. */
function frameOf(
  town: Town,
  rider: number,
  options: { readonly scatterItems?: number; readonly lotsOff?: boolean } = {},
) {
  return sceneFrame({
    profile: town.profile,
    origin: town.origin,
    state: atStartLine(town.profile),
    riderDistance: rider,
    worldCorridor: town.corridor,
    landClass: town.land,
    mappedTown: town.town,
    ...options,
  });
}

const gardenOf = (scatter: readonly ScatterItem[]): readonly ScatterItem[] =>
  scatter.filter((item) => item.setting === 'garden');

describe('a frame’s lot gardens — #4385, through `sceneFrame`', () => {
  const frame = frameOf(SUBURB, 1_000);
  const houses = housesOf(SUBURB, frame.scatter);
  const gardens = gardenOf(frame.scatter);

  it('carries the lots’ garden trees and shrubs among the frame’s scenery', () => {
    expect(houses.length).toBeGreaterThan(20);
    expect(gardens.filter((item) => item.kind === 'tree-broadleaf').length).toBeGreaterThan(10);
    expect(gardens.filter((item) => item.kind === 'shrub').length).toBeGreaterThan(10);
    for (const item of gardens) {
      expect(ownerOf(houses, item).distance).toBeLessThanOrEqual(LOT_TREE_REACH_METRES[1] + 1e-9);
    }
  });

  it('stands each on the frame’s drawn ground', () => {
    const ground = standingOnGround(
      gardens.map((item) => ({ x: item.x, y: Number.NaN, z: item.z })),
      frame.terrain.mesh,
    );
    expect(ground).toHaveLength(gardens.length);
    gardens.forEach((item, at) => expect(item.y).toBeCloseTo((ground[at] as ScatterItem).y, 3));
  });

  it('carries only the shrubs a frame can draw: the nearest not behind the rider', () => {
    // The road runs north, so a place's `z` is how far along it stands.
    const rider = 1_000;
    const carried = gardens.filter((item) => item.kind === 'shrub');
    const planted = gardensOf(SUBURB, houses).filter((item) => item.kind === 'shrub');
    // Non-vacuity: the lots in view plant several times what is carried.
    expect(planted.length).toBeGreaterThan(GARDEN_SHRUBS_CARRIED * 3);
    const away = (item: ScatterItem): number => Math.hypot(item.x, item.z - rider);
    const ahead = (item: ScatterItem): boolean => item.z - rider >= -GARDEN_SHRUB_BEHIND_METRES;
    const key = (item: ScatterItem): string => `${item.x.toFixed(3)},${item.z.toFixed(3)}`;
    const carriedKeys = new Set(carried.map(key));
    expect(carried.every(ahead)).toBe(true);
    const farthest = Math.max(...carried.map(away));
    const dropped = planted.filter((item) => !carriedKeys.has(key(item)));
    // Non-vacuity: shrubs behind the rider are nearer than the farthest carried.
    expect(dropped.some((item) => !ahead(item) && away(item) < farthest)).toBe(true);
    for (const item of dropped) {
      if (ahead(item)) expect(away(item)).toBeGreaterThanOrEqual(farthest - 1e-6);
    }
    // All of them: none of the nearest is at the edge of the drawn ground, where one may not stand.
    expect(carried).toHaveLength(GARDEN_SHRUBS_CARRIED);
    // And the trees are not counted among them.
    expect(gardens.filter((item) => item.kind === 'tree-broadleaf').length).toBeGreaterThan(
      carried.length * 2,
    );
  });

  it('gives a low rung’s slots to trees, not to shrubs nobody is shown', () => {
    const low = gardenOf(frameOf(SUBURB, 1_000, { scatterItems: 60 }).scatter);
    const shrubs = low.filter((item) => item.kind === 'shrub').length;
    expect(shrubs).toBeLessThanOrEqual(GARDEN_SHRUBS_CARRIED);
    expect(low.length - shrubs).toBeGreaterThan(40);
  });

  it('plants none where no lot is built: the `-lots` control', () => {
    expect(gardenOf(frameOf(SUBURB, 1_000, { lotsOff: true }).scatter)).toEqual([]);
  });

  it('is thinned by the quality ladder’s scatter rung with the rest of the scenery, nearest first', () => {
    const vegetation = (scatter: readonly ScatterItem[]) =>
      scatter.filter(
        (item) =>
          item.kind === 'tree-broadleaf' ||
          item.kind === 'tree-conifer' ||
          item.kind === 'shrub' ||
          item.kind === 'rock',
      );
    expect(vegetation(frameOf(SUBURB, 1_000, { scatterItems: 0 }).scatter)).toEqual([]);
    const most = 16;
    const low = frameOf(SUBURB, 1_000, { scatterItems: most }).scatter;
    expect(vegetation(low).length).toBeLessThanOrEqual(most);
    const kept = gardenOf(low);
    expect(kept.length).toBeGreaterThan(0);
    const away = (item: ScatterItem): number => {
      const near = nearestOnDrawnRoad(SUBURB.profile, SUBURB.origin, item.x, item.z, 100);
      return near === undefined
        ? Number.POSITIVE_INFINITY
        : Math.hypot(near.along - 1_000, near.lateral);
    };
    const farthest = Math.max(...kept.map(away));
    const key = (item: ScatterItem): string => `${item.x.toFixed(3)},${item.z.toFixed(3)}`;
    const keptKeys = new Set(kept.map(key));
    for (const item of gardens) {
      if (!keptKeys.has(key(item))) expect(away(item)).toBeGreaterThanOrEqual(farthest - 1e-6);
    }
  });
});

describe('a lot’s garden beside a row of shops, on commercial land — #4385', () => {
  // The lots' street with its land mapped commercial: every fifth plot is a row of
  // shops 20.4 m long, and the plots either side of it are houses with gardens.
  const HIGH_STREET = townOf(80, undefined, ROAD, [
    landBeside(ROAD, corridorOrigin(ROAD), 'landuse', 'commercial', 200, 1_800, -80, 80),
  ]);
  const BUILT = structuresOf(HIGH_STREET);
  const SHOPS = BUILT.filter((item) => item.kind === 'shop-row');
  /** How far a place is beside a shop row's outline, and before or behind it, metres: 0 where it is level with it. */
  const gaps = (item: ScatterItem, shop: ScatterItem) => {
    const { x, back, front } = STRUCTURE_FOOTPRINTS['shop-row'];
    const dx = item.x - shop.x;
    const dz = item.z - shop.z;
    const ahead = dx * Math.sin(shop.rotation) + dz * Math.cos(shop.rotation);
    const across = dx * Math.cos(shop.rotation) - dz * Math.sin(shop.rotation);
    return {
      beside: Math.max(0, Math.abs(across) - x),
      before: Math.max(0, back - ahead, ahead - front),
    };
  };
  /** Whether an item's crown is in a shop's wall, or before its front with under 2 m between them. */
  const inAShopFront = (item: ScatterItem, shops: readonly ScatterItem[] = SHOPS): boolean =>
    shops.some((shop) => {
      const { beside, before } = gaps(item, shop);
      return beside < crown(item) && before < crown(item) + GARDEN_FRONTAGE_METRES;
    });
  const crown = (item: ScatterItem): number =>
    GARDEN_REACH_AT_SCALE_ONE[item.kind === 'shrub' ? 'shrub' : 'tree-broadleaf'] *
    drawnScale(item).across;

  it('stands no tree or bush with its crown in a shop’s wall', () => {
    expect(SHOPS.length).toBeGreaterThan(10);
    const gardens = gardensOf(HIGH_STREET, BUILT);
    expect(gardens.filter((item) => item.kind === 'tree-broadleaf').length).toBeGreaterThan(50);
    expect(gardens.filter((item) => inAShopFront(item))).toEqual([]);
    // And front trees still stand beside the houses that have no shop for a neighbour.
    const lateral = (item: ScatterItem): number =>
      Math.abs(
        nearestOnDrawnRoad(HIGH_STREET.profile, HIGH_STREET.origin, item.x, item.z, 100)?.lateral ??
          Number.NaN,
      );
    expect(
      gardens.filter((item) => item.kind === 'tree-broadleaf' && lateral(item) < 12).length,
    ).toBeGreaterThan(10);
  });

  it('CONTROL: each garden asked for alone, with no neighbour to see, plants trees in front of the shops', () => {
    const alone = housesOf(HIGH_STREET, BUILT).flatMap((house) => gardensOf(HIGH_STREET, [house]));
    const inAWall = alone.filter((item) => item.kind === 'tree-broadleaf' && inAShopFront(item));
    // Past the frame's own clearance, which is from a building's middle.
    for (const tree of inAWall) {
      for (const shop of SHOPS) {
        expect(Math.hypot(tree.x - shop.x, tree.z - shop.z)).toBeGreaterThanOrEqual(
          BUILDING_CLEARANCE_METRES,
        );
      }
    }
    expect(inAWall.length).toBeGreaterThan(10);
  });

  it('and none through `sceneFrame`, where the frame’s own clearances have run', () => {
    let trees = 0;
    for (const rider of [400, 800, 1_200, 1_600]) {
      const frame = frameOf(HIGH_STREET, rider);
      const shops = frame.scatter.filter((item) => item.kind === 'shop-row');
      expect(shops.length).toBeGreaterThan(0);
      for (const item of frame.scatter) {
        if (item.setting !== 'garden') continue;
        if (item.kind === 'tree-broadleaf') trees += 1;
        expect(inAShopFront(item, shops)).toBe(false);
      }
    }
    expect(trees).toBeGreaterThan(40);
  });
});
