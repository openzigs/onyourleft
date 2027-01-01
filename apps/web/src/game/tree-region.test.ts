// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * #3321: a tree's size and species by region — smaller and wind-cut toward
 * the tree line and the far north, and spruce over fir in the boreal belt —
 * read through `scenery-plan.ts` §`drawnScale`, the one function the renderer
 * and every guard size a tree by, over trees `scatter.ts` §`scatterAt` places
 * at synthetic places: a level road at a latitude and an altitude, with a
 * field and a park beside it. Arithmetic, no real place.
 */

import { describe, expect, it } from 'vitest';

import type { RouteProfile } from '@onyourleft/domain';

import { landBeside } from './footprint-fixtures-testing';
import { landClassMask, NO_LAND_CLASS, type LandClassMask } from './land-class';
import { northRoute } from './route-fixtures-testing';
import { scatterAt, scatterSeed, type ScatterItem } from './scatter';
import {
  drawnScale,
  EXPOSURE_LATITUDE_DEGREES,
  EXPOSURE_TREE_LINE_SHARE,
  exposureOf,
  REGION_SHRINK,
  regionalVariant,
  regionScale,
  SCENERY_PLAN,
  shapeNameFor,
  BOREAL_LATITUDE_DEGREES,
} from './scenery-plan';
import { corridorOrigin } from './terrain';
import { treesStopMetres } from './tree-line';
import { treeLineMetres } from './world';
import type { WorldCorridor } from './world-data/corridor';

describe('how exposed a place is — #3321', () => {
  const at = (latitude: number, share: number) => ({
    latitude,
    altitude: share * treeLineMetres(latitude),
    treeLine: treeLineMetres(latitude),
  });

  it('is nought in the lowlands, and the browser gate’s fixtures are lowland', () => {
    expect(exposureOf(at(51.5, 0))).toBe(0);
    expect(exposureOf(at(51.5, EXPOSURE_TREE_LINE_SHARE))).toBe(0);
    expect(exposureOf({ latitude: 51.5, altitude: 40, treeLine: treeLineMetres(51.5) })).toBe(0);
  });

  it('rises toward the tree line, and is whole at it', () => {
    const half = EXPOSURE_TREE_LINE_SHARE + (1 - EXPOSURE_TREE_LINE_SHARE) / 2;
    expect(exposureOf(at(45, half))).toBeCloseTo(0.5, 9);
    expect(exposureOf(at(45, 1))).toBe(1);
    expect(exposureOf(at(45, 0.9))).toBeGreaterThan(exposureOf(at(45, 0.7)));
  });

  it('rises toward the far north, either side of the equator, and is whole where the tree line is the sea', () => {
    const [south, north] = EXPOSURE_LATITUDE_DEGREES;
    expect(exposureOf(at(south, 0))).toBe(0);
    expect(exposureOf(at((south + north) / 2, 0))).toBeCloseTo(0.5, 9);
    expect(exposureOf(at(-(south + north) / 2, 0))).toBeCloseTo(0.5, 9);
    expect(exposureOf({ latitude: 72, altitude: 0, treeLine: treeLineMetres(72) })).toBe(1);
    expect(exposureOf({ latitude: 72, altitude: -5, treeLine: treeLineMetres(72) })).toBe(1);
  });
});

describe('the size drawn by region, through `drawnScale` — #3321', () => {
  const tree = (exposure?: number): ScatterItem => ({
    kind: 'tree-broadleaf',
    x: 12,
    y: 0,
    z: 340,
    rotation: 0,
    scale: 1,
    variant: 0,
    setting: 'pasture',
    ...(exposure === undefined ? {} : { exposure }),
  });

  it('draws an exposed tree shorter, and narrower by less: wind-cut', () => {
    const lowland = { ...drawnScale(tree()) };
    const exposed = { ...drawnScale(tree(1)) };
    expect(exposed.up / lowland.up).toBeCloseTo(1 - REGION_SHRINK.up, 9);
    expect(exposed.across / lowland.across).toBeCloseTo(1 - REGION_SHRINK.across, 9);
    expect(REGION_SHRINK.up).toBeGreaterThan(REGION_SHRINK.across);
    const half = { ...drawnScale(tree(0.5)) };
    expect(half.up / lowland.up).toBeCloseTo(regionScale(0.5, 'up'), 9);
  });

  it('CONTROL: leaves a rock, and an item with no setting, the size they were', () => {
    const rock: ScatterItem = { ...tree(1), kind: 'rock' };
    const plainRock = { ...drawnScale({ ...rock, exposure: 0 }) };
    expect({ ...drawnScale(rock) }).toEqual(plainRock);
    const wild: ScatterItem = { ...tree(1), setting: undefined };
    expect({ ...drawnScale(wild) }).toEqual({ across: 1, up: 1 });
  });
});

describe('pine over fir in the boreal belt — #3321, #4640', () => {
  it('turns a planted fir into the nearest pine the setting grows, past the belt’s edge', () => {
    const table = SCENERY_PLAN.hedgerow['tree-conifer'];
    const fir = table.findIndex((shape) => shape.startsWith('generated_fir_'));
    expect(fir).toBeGreaterThanOrEqual(0);
    const north = regionalVariant('tree-conifer', 'hedgerow', fir, BOREAL_LATITUDE_DEGREES + 1);
    expect(shapeNameFor('tree-conifer', 'hedgerow', north)).toBe('generated_pine_c');
    // South of it, and for a broadleaf, the variant is its own.
    expect(regionalVariant('tree-conifer', 'hedgerow', fir, BOREAL_LATITUDE_DEGREES - 1)).toBe(fir);
    expect(regionalVariant('tree-broadleaf', 'hedgerow', fir, 65)).toBe(fir);
    // A pine already is one.
    const pine = table.indexOf('generated_pine_c');
    expect(regionalVariant('tree-conifer', 'hedgerow', pine, 65)).toBe(pine);
  });

  it('turns every setting’s firs that grows a pine, whichever of the pine’s shapes it grows — #4640', () => {
    for (const setting of ['open', 'wood-edge', 'hedgerow'] as const) {
      for (let variant = 0; variant < 6; variant += 1) {
        const there = regionalVariant('tree-conifer', setting, variant, 65);
        expect(shapeNameFor('tree-conifer', setting, there), setting).toMatch(/^generated_pine_/u);
      }
    }
  });

  it('CONTROL: keeps the forest’s firs, and the world with no map’s', () => {
    for (let variant = 0; variant < 6; variant += 1) {
      expect(regionalVariant('tree-conifer', 'wood', variant, 65)).toBe(variant);
      expect(regionalVariant('tree-conifer', undefined, variant, 65)).toBe(variant);
    }
  });
});

/** A level road at `latitude`, `altitude` metres up, with pasture and a park beside it. */
function place(
  latitude: number,
  altitude: number,
): {
  readonly profile: RouteProfile;
  readonly land: LandClassMask;
} {
  const profile = northRoute(3_000, () => altitude, { latitude });
  const origin = corridorOrigin(profile);
  const corridor: WorldCorridor = {
    routeId: 'tree-region',
    origin,
    covered: () => true,
    coveredBoxes: [{ minX: -1_000, maxX: 1_000, minZ: -500, maxZ: 3_500 }],
    landUse: [
      landBeside(profile, origin, 'landuse', 'farmland', 500, 2_500, 4, 300),
      landBeside(profile, origin, 'landuse', 'park', 500, 2_500, -300, -4),
    ],
    buildings: [],
    paths: [],
    streets: [],
  };
  return { profile, land: landClassMask(corridor) };
}

/** Every tree `scatterAt` places from 600 m to 2 400 m of a place. */
function treesAt(profile: RouteProfile, land: LandClassMask): readonly ScatterItem[] {
  return scatterAt(
    profile,
    corridorOrigin(profile),
    scatterSeed(profile),
    600,
    2_400,
    { maxItems: 100_000, riderMetres: 1_500 },
    land,
  ).filter((item) => item.kind === 'tree-broadleaf' || item.kind === 'tree-conifer');
}

/** The mean drawn height of `trees`, of the scale each was handed: what the region took. */
function meanShare(trees: readonly ScatterItem[]): number {
  let sum = 0;
  for (const tree of trees) sum += drawnScale(tree).up / drawnScale({ ...tree, exposure: 0 }).up;
  return sum / trees.length;
}

describe('trees placed at synthetic places — #3321, through `scatterAt`', () => {
  const lowland = place(51.5, 40);
  const high = place(45, 0.9 * treesStopMetres(45, { latitude: 45, longitude: -0.12 }));
  const north = place(64, 20);

  it('stands every mapped tree of a lowland its full size', () => {
    const trees = treesAt(lowland.profile, lowland.land);
    expect(trees.length).toBeGreaterThan(50);
    for (const tree of trees) expect(tree.exposure).toBeUndefined();
    expect(meanShare(trees)).toBe(1);
  });

  it('draws them smaller near the tree line and in the far north', () => {
    const highTrees = treesAt(high.profile, high.land);
    const northTrees = treesAt(north.profile, north.land);
    expect(highTrees.length).toBeGreaterThan(20);
    expect(northTrees.length).toBeGreaterThan(20);
    // 90 % of the way to the tree line: three quarters exposed.
    expect(meanShare(highTrees)).toBeCloseTo(regionScale(0.75, 'up'), 2);
    // 64°: 0.6 of the way from 55° to 70°.
    expect(meanShare(northTrees)).toBeCloseTo(regionScale(0.6, 'up'), 2);
    for (const tree of [...highTrees, ...northTrees]) {
      expect(drawnScale(tree).up).toBeLessThan(drawnScale({ ...tree, exposure: 0 }).up);
    }
  });

  it('grows pine and no fir on a boreal field and in its park', () => {
    const conifers = treesAt(north.profile, north.land).filter(
      (tree) => tree.kind === 'tree-conifer',
    );
    expect(conifers.length).toBeGreaterThan(10);
    for (const tree of conifers) {
      expect(shapeNameFor('tree-conifer', tree.setting, tree.variant)).toMatch(/^generated_pine_/u);
    }
  });

  /** Every bush `scatterAt` places from 600 m to 2 400 m of a place, as the shape it is drawn. */
  const bushesAt = (where: ReturnType<typeof place>): readonly string[] =>
    scatterAt(
      where.profile,
      corridorOrigin(where.profile),
      scatterSeed(where.profile),
      600,
      2_400,
      { maxItems: 100_000, riderMetres: 1_500 },
      where.land,
    )
      .filter((item) => item.kind === 'shrub' && item.setting === 'park')
      .map((item) => shapeNameFor('shrub', item.setting, item.variant));

  it('grows no tender bush in a boreal park, where a lowland park flowers — #4669', () => {
    const northern = bushesAt(north);
    const southern = bushesAt(lowland);
    expect(northern.length).toBeGreaterThan(10);
    expect(southern.length).toBeGreaterThan(10);
    // A lowland park's bushes are its laurels and its flowering bushes, both.
    expect([...new Set(southern)].sort()).toEqual(['didelta_spinosa_small', 'grown_laurel']);
    // Past the boreal edge every one of them is the hardy laurel.
    expect([...new Set(northern)]).toEqual(['grown_laurel']);
  });

  it('CONTROL: leaves the world with no map data as it was at the same high place', () => {
    const wild = treesAt(high.profile, NO_LAND_CLASS);
    expect(wild.length).toBeGreaterThan(20);
    for (const tree of wild) {
      expect(tree.exposure).toBeUndefined();
      expect(tree.setting).toBeUndefined();
      expect(drawnScale(tree).up).toBe(tree.scale);
      expect(drawnScale(tree).across).toBe(tree.scale);
    }
  });
});
