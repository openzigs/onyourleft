// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * #1660's lever reaches the thing it names: the realistic page's town, planned
 * from the page's own parsed config, has its L-shaped houses pitched without
 * `-split-roofs` and flat with it. Red if the lever is parsed but not handed
 * to the planner. Since #1782 `-house-archetypes` likewise: the street of
 * houses has its archetypes without it, and none, planned as before, with it.
 * Since #1785 `-roof-variants` likewise: the street's variants without it, and
 * none with it; and since #1786 `-dormer-variants`: the Foursquares' hipped
 * dormers without it, and none with it; and since #1784 `-archetype-porches`:
 * the bungalows' wide eaves without it, and #1581's with it; and since #1783
 * `-commercial-archetypes`: the commercial street's archetypes without it,
 * and none with it — and since #1922, the pair's frames planted alike but on
 * the driveways a garden apartment gives up. Since #1790 `-mapped-roof-shape`:
 * the tagged street's roofs as tagged without it, and every tag ignored with it.
 * Since #1792 `-mapped-paint`: the painted street's walls in their tagged
 * materials without it, and every colour and material ignored with it.
 * Since #1793 `-start-year`: the dated road's 1915 houses Foursquares without
 * it, and every year ignored with it.
 * Since #1794 `-landmark-churches`: the street of churches' naves under their
 * steep gables without it, and every one planned as before with it. Since
 * #1795 `-landmark-civic`: the town halls' and schools' odd-bayed brick fronts
 * without it, and every one planned as before with it. Since #3251
 * `-house-styles`: the model street, a town's, drawn with none of #1585's
 * traditional models without it, and with them, as before, with it.
 */

import { describe, expect, it } from 'vitest';

import {
  FOOTPRINT_ROLES,
  FOOTPRINT_VERTEX_FLOATS,
  footprintPlans,
  MAPPED_ROOFS,
  mappedTown,
  minimumAreaRectangle,
  type FootprintPlan,
} from '../../src/game/footprint-buildings';
import {
  churchStreetFixture,
  cityStreetscapeFixture,
  civicStreetFixture,
  commercialStreetFixture,
  datedStreetFixture,
  houseStreetFixture,
  mappedPaintStreetFixture,
  mappedRoofStreetFixture,
  mixedTownFixture,
  neighbourhoodFixture,
  planFingerprint,
  poiStreetFixture,
  richmondStreetFixture,
  terraceStreetFixture,
  typedStreetFixture,
  untaggedStreetFixture,
} from '../../src/game/footprint-fixtures-testing';
import { NO_BUILDING_FIELDS, type BuildingFeature } from '@onyourleft/map-features';
import { BUILDING_ARCHETYPES } from '../../src/game/building-archetypes';
import { HOUSE_ARCHETYPES, ROOF_VARIANTS } from '../../src/game/house-archetypes';
import {
  clearOfDriveways,
  mappedBuildingsOf,
  onMappedGround,
} from '../../src/game/mapped-buildings';
import {
  PARKED_CAR_NEAR_METRES,
  PARKED_CARS_NEAR_MAX,
  type ParkedCar,
} from '../../src/game/parked-cars';
import { REALISTIC_LADDER, type QualitySettings } from '../../src/game/quality';
import { rectanglesOf } from '../../src/game/rectilinear-roofs';
import type { ScatterItem } from '../../src/game/scatter';
import { sideRoadNaturalMargin } from '../../src/game/scene';
import { SETTLEMENT_CLEARED_KINDS } from '../../src/game/settlements';
import { drawnRoadPosition } from '../../src/game/terrain';

import { parseConfig } from './config';
import { rideFrame } from './frame';
import { plannedTown } from './town';

describe('the realistic page’s `split-roofs` lever — #1660', () => {
  const town = mixedTownFixture();
  /** The town's split houses — 2 or 3 rectangles — and how many of them are pitched. */
  const pitchedSplit = (query: string): { readonly split: number; readonly pitched: number } => {
    const { plans } = plannedTown(town, parseConfig(query).leversOff);
    const split = plans.filter((plan) => (rectanglesOf(plan.footprint)?.length ?? 1) > 1);
    return { split: split.length, pitched: split.filter((plan) => plan.roof !== 'flat').length };
  };

  it('pitches the town’s L-shaped houses on the product’s page', () => {
    const product = pitchedSplit('?town=mixed');
    expect(product.split).toBeGreaterThan(0);
    expect(product.pitched).toBeGreaterThan(0);
  });

  it('puts every one of them flat with `levers=-split-roofs`, which is main’s rule', () => {
    const control = pitchedSplit('?town=mixed&levers=-split-roofs');
    expect(control.split).toBeGreaterThan(0);
    expect(control.pitched).toBe(0);
  });
});

describe('the realistic page’s `house-archetypes` lever — #1782', () => {
  const street = houseStreetFixture();

  it('gives the street of houses every archetype on the product’s page', () => {
    const { plans } = plannedTown(street, parseConfig('?town=houses').leversOff);
    const archetypes = new Set(plans.map((plan) => plan.archetype));
    for (const archetype of HOUSE_ARCHETYPES) expect(archetypes).toContain(archetype);
  });

  it('plans every house with none, as the planner with them off does, with `levers=-house-archetypes`', () => {
    const { land, plans, urban } = plannedTown(
      street,
      parseConfig('?town=houses&levers=-house-archetypes').leversOff,
    );
    expect(plans.every((plan) => plan.archetype === 'unknown')).toBe(true);
    const off = footprintPlans(
      street.corridor,
      land,
      street.profile,
      street.origin,
      undefined,
      urban,
      { houseArchetypes: false },
    ).plans;
    expect(plans.length).toBe(off.length);
    plans.forEach((plan, index) => {
      for (const role of FOOTPRINT_ROLES) {
        expect(plan.triangles[role]).toStrictEqual(off[index]?.triangles[role]);
      }
    });
  });
});

describe('the realistic page’s `roof-variants` lever — #1785', () => {
  const street = houseStreetFixture();

  it('gives the street of houses every roof variant on the page', () => {
    // #3251: with `-house-styles`, the look pair this lever is taken on. On the product's page
    // most of this village street is contemporary, and a contemporary house wears no variant.
    const { plans } = plannedTown(
      street,
      parseConfig('?town=houses&levers=-house-styles').leversOff,
    );
    const variants = new Set(plans.map((plan) => plan.roofVariant));
    for (const variant of ROOF_VARIANTS) expect(variants).toContain(variant);
  });

  it('plans every house as the planner with them off does, with `levers=-roof-variants`', () => {
    const { land, plans, urban } = plannedTown(
      street,
      parseConfig('?town=houses&levers=-roof-variants').leversOff,
    );
    expect(plans.every((plan) => plan.roofVariant === 'plain')).toBe(true);
    const off = footprintPlans(
      street.corridor,
      land,
      street.profile,
      street.origin,
      undefined,
      urban,
      { roofVariants: false },
    ).plans;
    expect(plans.length).toBe(off.length);
    plans.forEach((plan, index) => {
      for (const role of FOOTPRINT_ROLES) {
        expect(plan.triangles[role]).toStrictEqual(off[index]?.triangles[role]);
      }
    });
  });
});

describe('the realistic page’s `mapped-paint` lever — #1792', () => {
  const street = mappedPaintStreetFixture();

  it('draws every tagged wall in its material on the product’s page', () => {
    const { plans } = plannedTown(street, parseConfig('?town=painted').leversOff);
    expect(plans).toHaveLength(street.corridor.buildings.length);
    const wanted = { brick: 'brick', plaster: 'render', concrete: 'concrete', metal: 'corrugated' };
    plans.forEach((plan, index) => {
      const material = street.corridor.buildings[index]?.wallMaterial ?? null;
      if (material === 'wood') expect(plan.cladding.wall).toBe('clapboard');
      else if (material !== null && material in wanted) {
        expect(plan.surfaces.wall).toBe(wanted[material as keyof typeof wanted]);
        expect(plan.cladding.wall).toBe('photograph');
      }
    });
  });

  it('plans every house as the planner with them off does, with `levers=-mapped-paint`', () => {
    const { land, plans, urban } = plannedTown(
      street,
      parseConfig('?town=painted&levers=-mapped-paint').leversOff,
    );
    const off = footprintPlans(
      street.corridor,
      land,
      street.profile,
      street.origin,
      undefined,
      urban,
      { mappedPaint: false },
    ).plans;
    expect(plans.length).toBe(off.length);
    expect(planFingerprint(plans)).toBe(planFingerprint(off));
    expect(plans.map((plan) => plan.surfaces)).toStrictEqual(off.map((plan) => plan.surfaces));
    // Not vacuous: with the lever on, the same street plans otherwise.
    const on = plannedTown(street, parseConfig('?town=painted').leversOff).plans;
    expect(on.map((plan) => plan.surfaces)).not.toStrictEqual(plans.map((plan) => plan.surfaces));
  });
});

describe('the realistic page’s `start-year` lever — #1793', () => {
  const road = datedStreetFixture();

  it('draws the dated road’s 1915 houses as Foursquares on the product’s page', () => {
    const { plans } = plannedTown(road, parseConfig('?town=dated').leversOff);
    const of1915 = plans.filter((_, index) => road.corridor.buildings[index]?.startYear === 1915);
    expect(of1915.length).toBeGreaterThan(0);
    expect(of1915.every((plan) => plan.archetype === 'foursquare')).toBe(true);
  });

  it('plans the dated road, with `levers=-start-year`, as the planner with the years off does', () => {
    const { land, plans, urban } = plannedTown(
      road,
      parseConfig('?town=dated&levers=-start-year').leversOff,
    );
    const off = footprintPlans(road.corridor, land, road.profile, road.origin, undefined, urban, {
      mappedStartYear: false,
    }).plans;
    expect(planFingerprint(plans)).toBe(planFingerprint(off));
    expect(plans.some((plan) => plan.archetype === 'foursquare')).toBe(false);
  });
});

describe('the realistic page’s `house-styles` lever — #3251', () => {
  const street = richmondStreetFixture();
  const modelled = (plans: readonly FootprintPlan[]): number =>
    plans.filter((plan) => plan.model !== undefined).length;

  it('draws the model street’s village stretch with few of #1585’s models and its rural stretch with all of them', () => {
    const on = plannedTown(street, parseConfig('?town=richmond').leversOff).plans;
    const off = plannedTown(
      street,
      parseConfig('?town=richmond&levers=-house-styles').leversOff,
    ).plans;
    expect(on.length).toBe(off.length);
    const drawn = { village: { on: 0, off: 0 }, rural: { on: 0, off: 0 } };
    on.forEach((plan, index) => {
      const before = off[index];
      if (before?.model === undefined) {
        // The style never gives a footprint a model it did not have.
        expect(plan.model).toBeUndefined();
        return;
      }
      // The page classes this street a village's and then a rural stretch, and nothing else.
      if (plan.urban !== 'village' && plan.urban !== 'rural') throw new Error(plan.urban);
      drawn[plan.urban].on += plan.model === undefined ? 0 : 1;
      drawn[plan.urban].off += 1;
      // Every committed model is traditional: beside the rural stretch, the model it had.
      if (plan.urban === 'rural') expect(plan.model?.model).toBe(before.model.model);
    });
    expect(drawn.rural.off).toBeGreaterThan(5);
    expect(drawn.rural.on).toBe(drawn.rural.off);
    // The village stretch: its houses' seeded traditional half keeps a model, and its shops all do.
    expect(drawn.village.off).toBeGreaterThan(10);
    expect(drawn.village.on).toBeLessThan(drawn.village.off);
    expect(drawn.village.on).toBeGreaterThan(0);
  });

  it('plans the street, with `levers=-house-styles`, as the planner with them off does, its models back', () => {
    const { land, plans, urban } = plannedTown(
      street,
      parseConfig('?town=richmond&levers=-house-styles').leversOff,
    );
    const off = footprintPlans(
      street.corridor,
      land,
      street.profile,
      street.origin,
      undefined,
      urban,
      { houseStyles: false },
    ).plans;
    expect(plans.map((plan) => plan.model?.model)).toEqual(off.map((plan) => plan.model?.model));
    // Not vacuous: on, the street has fewer models.
    const on = plannedTown(street, parseConfig('?town=richmond').leversOff).plans;
    expect(modelled(plans)).toBeGreaterThan(30);
    expect(modelled(on)).toBeLessThan(modelled(plans));
  });

  it('draws the street of houses and the mixed town contemporary on the product’s page, and not with the lever', () => {
    for (const [town, query] of [
      [houseStreetFixture(), 'houses'],
      [mixedTownFixture(), 'mixed'],
    ] as const) {
      const contemporary = (levers: string): number =>
        plannedTown(town, parseConfig(`?town=${query}${levers}`).leversOff).plans.filter((plan) =>
          plan.archetype.startsWith('contemporary'),
        ).length;
      expect(contemporary(''), query).toBeGreaterThan(10);
      expect(contemporary('&levers=-house-styles'), query).toBe(0);
      // And with no class there is no modern setting.
      expect(contemporary('&levers=-urban-class'), query).toBe(0);
    }
  });

  it('draws every footprint traditional with `levers=-urban-class`, which gives the street no class', () => {
    const { plans } = plannedTown(
      street,
      parseConfig('?town=richmond&levers=-urban-class').leversOff,
    );
    expect(modelled(plans)).toBe(54);
  });
});

describe('the realistic page’s `landmark-civic` lever — #1795', () => {
  const street = civicStreetFixture();

  it('draws the street’s town halls and schools in brick on the product’s page', () => {
    const { plans } = plannedTown(street, parseConfig('?town=civic').leversOff);
    const fits = new Set(['hall', 'flat-hall', 'school']);
    plans.forEach((plan, index) => {
      if (fits.has(street.rows[index]?.[0] ?? '')) expect(plan.surfaces.wall).toBe('brick');
    });
  });

  it('plans the street, with `levers=-landmark-civic`, as the planner with them off does', () => {
    const { land, plans, urban } = plannedTown(
      street,
      parseConfig('?town=civic&levers=-landmark-civic').leversOff,
    );
    const off = footprintPlans(
      street.corridor,
      land,
      street.profile,
      street.origin,
      undefined,
      urban,
      { landmarkCivic: false },
    ).plans;
    expect(planFingerprint(plans)).toBe(planFingerprint(off));
    // Not vacuous: on, the street plans otherwise.
    const on = plannedTown(street, parseConfig('?town=civic').leversOff).plans;
    expect(planFingerprint(on)).not.toBe(planFingerprint(plans));
  });
});

describe('the realistic page’s `landmark-churches` lever — #1794', () => {
  const street = churchStreetFixture();

  it('draws the street’s churches under their steep gables on the product’s page', () => {
    const { plans } = plannedTown(street, parseConfig('?town=churches').leversOff);
    const naves = plans.filter((plan) => plan.roof === 'gable' && plan.pitchDegrees === 45);
    expect(naves.length).toBeGreaterThanOrEqual(5);
  });

  it('plans the street, with `levers=-landmark-churches`, as the planner with them off does', () => {
    const { land, plans, urban } = plannedTown(
      street,
      parseConfig('?town=churches&levers=-landmark-churches').leversOff,
    );
    const off = footprintPlans(
      street.corridor,
      land,
      street.profile,
      street.origin,
      undefined,
      urban,
      { landmarkChurches: false },
    ).plans;
    expect(planFingerprint(plans)).toBe(planFingerprint(off));
    expect(plans.some((plan) => plan.pitchDegrees === 45)).toBe(false);
  });
});

describe('the realistic page’s `mapped-roof-shape` lever — #1790', () => {
  const street = mappedRoofStreetFixture();

  it('draws every tagged roof as tagged on the product’s page', () => {
    const { plans } = plannedTown(street, parseConfig('?town=roofs').leversOff);
    expect(plans).toHaveLength(street.corridor.buildings.length);
    plans.forEach((plan, index) => {
      const shape = street.corridor.buildings[index]?.roofShape ?? null;
      if (shape !== null) expect(plan.roof).toBe(MAPPED_ROOFS[shape].roof);
    });
    expect(plans.some((plan) => plan.roofVariant === 'skillion')).toBe(true);
  });

  it('plans every house as the planner with them off does, with `levers=-mapped-roof-shape`', () => {
    const { land, plans, urban } = plannedTown(
      street,
      parseConfig('?town=roofs&levers=-mapped-roof-shape').leversOff,
    );
    expect(plans.some((plan) => plan.roofVariant === 'skillion')).toBe(false);
    const off = footprintPlans(
      street.corridor,
      land,
      street.profile,
      street.origin,
      undefined,
      urban,
      { mappedRoofShape: false },
    ).plans;
    expect(plans.length).toBe(off.length);
    plans.forEach((plan, index) => {
      for (const role of FOOTPRINT_ROLES) {
        expect(plan.triangles[role]).toStrictEqual(off[index]?.triangles[role]);
      }
    });
  });
});

describe('the realistic page’s `dormer-variants` lever — #1786', () => {
  const street = houseStreetFixture();
  const foursquareDormers = (query: string): number =>
    plannedTown(street, parseConfig(query).leversOff)
      .plans.filter((plan) => plan.archetype === 'foursquare')
      .reduce((sum, plan) => sum + plan.dormers, 0);

  it('stands a dormer on the street’s Foursquares on the page', () => {
    // #3251: with `-house-styles`, for the reason the roof variants' case gives.
    expect(foursquareDormers('?town=houses&levers=-house-styles')).toBeGreaterThan(3);
  });

  it('plans every house as the planner with them off does, with `levers=-dormer-variants`', () => {
    expect(foursquareDormers('?town=houses&levers=-dormer-variants')).toBe(0);
    const { land, plans, urban } = plannedTown(
      street,
      parseConfig('?town=houses&levers=-dormer-variants').leversOff,
    );
    const off = footprintPlans(
      street.corridor,
      land,
      street.profile,
      street.origin,
      undefined,
      urban,
      { dormerVariants: false },
    ).plans;
    expect(plans.length).toBe(off.length);
    plans.forEach((plan, index) => {
      for (const role of FOOTPRINT_ROLES) {
        expect(plan.triangles[role]).toStrictEqual(off[index]?.triangles[role]);
      }
    });
  });
});

describe('the realistic page’s `archetype-porches` lever — #1784', () => {
  const street = houseStreetFixture();
  /** How far the street's bungalows' roofs reach past their walls across their slopes, at most. */
  const bungalowEaves = (query: string): number =>
    Math.max(
      ...plannedTown(street, parseConfig(query).leversOff)
        .plans.filter((plan) => plan.archetype === 'bungalow')
        .map((plan) => {
          const rectangle = minimumAreaRectangle(plan.footprint);
          const floats = plan.triangles.roof;
          let reach = 0;
          for (let at = 0; at < floats.length; at += FOOTPRINT_VERTEX_FLOATS) {
            const dx = (floats[at] as number) - rectangle.cx;
            const dz = (floats[at + 2] as number) - rectangle.cz;
            reach = Math.max(
              reach,
              Math.abs(-dx * rectangle.uz + dz * rectangle.ux) - rectangle.halfShort,
            );
          }
          return reach;
        }),
    );

  it('gives the street’s bungalows their wide eaves on the product’s page', () => {
    expect(bungalowEaves('?town=houses')).toBeCloseTo(0.65, 3);
  });

  it('plans every house as the planner with them off does, with `levers=-archetype-porches`', () => {
    expect(bungalowEaves('?town=houses&levers=-archetype-porches')).toBeCloseTo(0.4, 3);
    const { land, plans, urban } = plannedTown(
      street,
      parseConfig('?town=houses&levers=-archetype-porches').leversOff,
    );
    const off = footprintPlans(
      street.corridor,
      land,
      street.profile,
      street.origin,
      undefined,
      urban,
      { archetypePorches: false },
    ).plans;
    expect(plans.length).toBe(off.length);
    plans.forEach((plan, index) => {
      for (const role of FOOTPRINT_ROLES) {
        expect(plan.triangles[role]).toStrictEqual(off[index]?.triangles[role]);
      }
    });
  });
});

describe('the realistic page’s `commercial-archetypes` lever — #1783', () => {
  const street = commercialStreetFixture();

  it('gives the commercial street every archetype on the product’s page', () => {
    const { plans } = plannedTown(street, parseConfig('?town=commercial').leversOff);
    const archetypes = new Set(plans.map((plan) => plan.buildingArchetype));
    for (const archetype of BUILDING_ARCHETYPES) expect(archetypes).toContain(archetype);
  });

  it('plans every footprint with none, as the planner with them off does, with `levers=-commercial-archetypes`', () => {
    const { land, plans, urban } = plannedTown(
      street,
      parseConfig('?town=commercial&levers=-commercial-archetypes').leversOff,
    );
    expect(plans.every((plan) => plan.buildingArchetype === 'unknown')).toBe(true);
    const off = footprintPlans(
      street.corridor,
      land,
      street.profile,
      street.origin,
      undefined,
      urban,
      { commercialArchetypes: false },
    ).plans;
    expect(plans.length).toBe(off.length);
    plans.forEach((plan, index) => {
      for (const role of FOOTPRINT_ROLES) {
        expect(plan.triangles[role]).toStrictEqual(off[index]?.triangles[role]);
      }
    });
  });

  // #1922: the owner's pair showed roadside trees moving with the lever. The one
  // way it reaches the planting is the driveway a garden apartment gives up
  // (`building-archetypes.ts` §`GARDEN_APARTMENT_FEATURES`): with the lever off
  // its seeded garage has one, whose ground #1588 clears; with it on there is
  // none, so that ground is planted as any other. Since #2428 a wall, hedge or
  // fence across that driveway is cleared off it too, and stands with it gone.
  // Nothing else may move.
  it('moves no tree, shrub or structure but those on a driveway a garden apartment gives up — #1922', () => {
    const top = REALISTIC_LADDER[0] as QualitySettings;
    /** The page's town for `query`, built as `realistic-harness.ts` builds it. */
    const town = (query: string) => {
      const { land, plans, urban } = plannedTown(street, parseConfig(query).leversOff);
      return {
        plans,
        town: {
          corridor: street.corridor,
          land,
          buildings: mappedBuildingsOf(plans),
          lots: mappedTown(street.corridor, plans, urban),
        },
      };
    };
    const on = town('?town=commercial&levers=-people');
    const off = town('?town=commercial&levers=-people,-commercial-archetypes');
    // The driveways the lever takes away: a garden apartment's, whose plan has one without it.
    const dropped = mappedBuildingsOf(
      off.plans.filter((plan, index) => {
        const archetyped = on.plans[index] as FootprintPlan;
        return (
          plan.driveway.length > 0 &&
          archetyped.driveway.length === 0 &&
          archetyped.buildingArchetype === 'garden-apartment'
        );
      }),
    );
    const key = (item: ScatterItem): string => `${item.kind} ${String(item.x)} ${String(item.z)}`;
    let planted = 0;
    for (let distance = 900; distance <= 2_700; distance += 100) {
      const frame = (built: ReturnType<typeof town>): readonly ScatterItem[] =>
        rideFrame({
          profile: street.profile,
          origin: street.origin,
          distance,
          elapsed: 1,
          rung: top,
          peopleOff: true,
          town: built.town,
        }).scatter;
      const archetyped = frame(on);
      const control = frame(off);
      const archetypedKeys = new Set(archetyped.map(key));
      // Everything the pair's control draws, the product draws too: the lever only plants.
      for (const item of control) {
        expect(archetypedKeys.has(key(item)), `${key(item)} at ${String(distance)} m`).toBe(true);
      }
      const controlKeys = new Set(control.map(key));
      for (const item of archetyped) {
        if (controlKeys.has(key(item))) continue;
        // #2428: a structure across a dropped driveway was cleared off it, and
        // stands with the driveway gone; it stands across no other.
        if (!SETTLEMENT_CLEARED_KINDS.has(item.kind)) {
          expect(clearOfDriveways([item], dropped), key(item)).toStrictEqual([]);
          expect(clearOfDriveways([item], on.town.buildings), key(item)).toStrictEqual([item]);
          continue;
        }
        // And what it plants stands on a dropped driveway's ground, within its
        // own drawn reach of it since #2428, and on no building's.
        expect(
          onMappedGround(dropped, item.x, item.z, sideRoadNaturalMargin(item)),
          key(item),
        ).toBe(true);
        expect(onMappedGround(on.town.buildings, item.x, item.z), key(item)).toBe(false);
        planted += 1;
      }
    }
    // The control: the street has a dropped driveway with planting on its ground, as the owner saw.
    expect(dropped.plans.length).toBeGreaterThan(0);
    expect(planted).toBeGreaterThan(0);
  }, 30_000);
});

describe('the realistic page’s `building-type` lever — #1791', () => {
  const street = typedStreetFixture();

  it('draws the typed street’s church as no house on the product’s page', () => {
    const { plans } = plannedTown(street, parseConfig('?town=typed').leversOff);
    const churches = plans.filter((_, index) => street.rows[index] === 'church');
    expect(churches.length).toBeGreaterThan(0);
    expect(churches.every((plan) => plan.archetype === 'unknown' && plan.dormers === 0)).toBe(true);
  });

  it('plans the fully typed street, with `levers=-building-type`, as the same street untyped', () => {
    const off = plannedTown(street, parseConfig('?town=typed&levers=-building-type').leversOff);
    const untyped = plannedTown(
      {
        ...street,
        corridor: {
          ...street.corridor,
          buildings: street.corridor.buildings.map((building): BuildingFeature => ({
            ...building,
            ...NO_BUILDING_FIELDS,
          })),
        },
      },
      // #2023: untyped, the shed's footprint is inferred a shed; that is its own lever's.
      parseConfig('?town=typed&levers=-inferred-outbuildings').leversOff,
    );
    expect(planFingerprint(off.plans)).toBe(planFingerprint(untyped.plans));
    // Not vacuous: the product's page plans the typed street otherwise.
    expect(planFingerprint(plannedTown(street, []).plans)).not.toBe(planFingerprint(untyped.plans));
  });
});

describe('the realistic page’s `steeples` lever — #2021', () => {
  const street = typedStreetFixture();
  const churchesOf = (plans: readonly FootprintPlan[]): FootprintPlan[] =>
    plans.filter((_, index) => street.rows[index] === 'church');

  it('draws the typed street’s church with its steeple on the product’s page', () => {
    const churches = churchesOf(plannedTown(street, parseConfig('?town=typed').leversOff).plans);
    expect(churches).toHaveLength(2);
    expect(churches.every((plan) => plan.steeple)).toBe(true);
  });

  it('plans the typed street, with `levers=-steeples`, with no steeple', () => {
    const off = plannedTown(street, parseConfig('?town=typed&levers=-steeples').leversOff);
    expect(off.plans.some((plan) => plan.steeple)).toBe(false);
    // Not vacuous: on, the page plans the street otherwise.
    expect(planFingerprint(off.plans)).not.toBe(planFingerprint(plannedTown(street, []).plans));
  });
});

describe('the realistic page’s `inferred-outbuildings` lever — #2023', () => {
  const street = untaggedStreetFixture();

  it('draws the untagged street’s garages and sheds as inferred on the product’s page', () => {
    const { plans } = plannedTown(street, parseConfig('?town=untagged').leversOff);
    const garages = plans.filter(
      (_, index) => street.rows[index] === 'garage' && street.subjects[index] === true,
    );
    expect(garages).toHaveLength(2);
    expect(garages.every((plan) => plan.family === 'garage' && plan.inferred)).toBe(true);
  });

  it('plans the untagged street, with `levers=-inferred-outbuildings`, inferring no garage or shed', () => {
    const off = plannedTown(
      street,
      parseConfig('?town=untagged&levers=-inferred-outbuildings').leversOff,
    );
    // #2024: the barns are their own lever's.
    expect(
      off.plans.some(
        (plan) => plan.inferred && (plan.family === 'garage' || plan.family === 'shed'),
      ),
    ).toBe(false);
    // Not vacuous: on, the page plans the street otherwise.
    expect(planFingerprint(off.plans)).not.toBe(planFingerprint(plannedTown(street, []).plans));
  });
});

describe('the realistic page’s `inferred-barns` lever — #2024', () => {
  const street = untaggedStreetFixture();
  const barnsOf = (plans: readonly FootprintPlan[]): FootprintPlan[] =>
    plans.filter((_, index) => street.rows[index] === 'barn' && street.subjects[index] === true);

  it('draws the untagged street’s rural barns as inferred on the product’s page', () => {
    const barns = barnsOf(plannedTown(street, parseConfig('?town=untagged').leversOff).plans);
    expect(barns).toHaveLength(2);
    expect(barns.every((plan) => plan.family === 'barn' && plan.inferred)).toBe(true);
  });

  it('plans the untagged street, with `levers=-inferred-barns`, inferring no barn', () => {
    const off = plannedTown(street, parseConfig('?town=untagged&levers=-inferred-barns').leversOff);
    expect(
      off.plans.some((plan) => plan.family === 'barn' || plan.family === 'pole-building'),
    ).toBe(false);
    // The garages stay: only the barn rule is off.
    expect(off.plans.some((plan) => plan.family === 'garage')).toBe(true);
  });
});

describe('the realistic page’s `shop-aprons` lever — #2848', () => {
  const street = commercialStreetFixture();

  it('lays an apron before every main-street block on the product’s page', () => {
    const { plans } = plannedTown(street, parseConfig('?town=commercial').leversOff);
    const blocks = plans.filter((plan) => plan.buildingArchetype === 'main-street');
    expect(blocks.length).toBeGreaterThan(0);
    expect(blocks.every((plan) => plan.apron.length > 0 && plan.triangles.apron.length > 0)).toBe(
      true,
    );
  });

  it('plans every footprint with none, and otherwise as the product does, with `levers=-shop-aprons`', () => {
    const on = plannedTown(street, parseConfig('?town=commercial').leversOff).plans;
    const off = plannedTown(
      street,
      parseConfig('?town=commercial&levers=-shop-aprons').leversOff,
    ).plans;
    expect(off.length).toBe(on.length);
    off.forEach((plan, index) => {
      expect(plan.apron).toHaveLength(0);
      for (const role of FOOTPRINT_ROLES) {
        if (role === 'apron') expect(plan.triangles[role]).toHaveLength(0);
        else expect(plan.triangles[role]).toStrictEqual(on[index]?.triangles[role]);
      }
    });
  });
});

describe('the realistic page’s `facade-kit` lever — #3334', () => {
  it.each([
    ['terrace', terraceStreetFixture(), 'townhouse'],
    ['city', cityStreetscapeFixture(), 'office'],
  ] as const)(
    'wraps the mapped footprints of `town=%s` on the product’s page, as the press classes the street',
    (town, street, kind) => {
      const { plans } = plannedTown(street, parseConfig(`?town=${town}`).leversOff);
      const wrapped = plans.filter((plan) => plan.kit !== undefined);
      expect(wrapped.length).toBeGreaterThan(10);
      expect(wrapped.some((plan) => plan.kit?.kind === kind)).toBe(true);
      // By setting, as the press read it: every wrap stands beside a town's or a city centre's stretch.
      for (const plan of wrapped) expect(['town', 'city-centre']).toContain(plan.urban);
    },
  );

  it('plans every footprint with no wrap, and otherwise as the product does, with `levers=-facade-kit`', () => {
    const street = terraceStreetFixture();
    const on = plannedTown(street, parseConfig('?town=terrace').leversOff).plans;
    const off = plannedTown(
      street,
      parseConfig('?town=terrace&levers=-facade-kit').leversOff,
    ).plans;
    expect(off.length).toBe(on.length);
    expect(on.some((plan) => plan.kit !== undefined)).toBe(true);
    off.forEach((plan, index) => {
      expect(plan.kit).toBeUndefined();
      for (const role of FOOTPRINT_ROLES) {
        expect(plan.triangles[role]).toStrictEqual(on[index]?.triangles[role]);
      }
    });
  });
});

describe('the realistic page’s `inferred-commercial` lever — #2026', () => {
  const street = untaggedStreetFixture();
  const shopsOf = (plans: readonly FootprintPlan[]): FootprintPlan[] =>
    plans.filter(
      (_, index) => street.rows[index] === 'commercial' && street.subjects[index] === true,
    );

  it('draws the untagged street’s big footprints on the main street as shops on the product’s page', () => {
    const shops = shopsOf(plannedTown(street, parseConfig('?town=untagged').leversOff).plans);
    expect(shops).toHaveLength(2);
    expect(shops.every((plan) => plan.family === 'commercial' && plan.inferred)).toBe(true);
  });

  it('plans the untagged street, with `levers=-inferred-commercial`, inferring no shop', () => {
    const off = plannedTown(
      street,
      parseConfig('?town=untagged&levers=-inferred-commercial').leversOff,
    );
    expect(off.plans.some((plan) => plan.family === 'commercial' && plan.inferred)).toBe(false);
    // The garages and barns stay: only the shop rule is off.
    expect(off.plans.some((plan) => plan.family === 'garage')).toBe(true);
    expect(off.plans.some((plan) => plan.family === 'barn')).toBe(true);
  });
});

describe('the realistic page’s `map-pois` lever — #2975', () => {
  const street = poiStreetFixture();
  const rowOf = (plans: readonly FootprintPlan[], row: string): FootprintPlan[] =>
    plans.filter((_, index) => street.rows[index] === row);

  it('draws the POI street’s shops with shop fronts and its fuel station as a canopy on the product’s page', () => {
    const { plans } = plannedTown(street, parseConfig('?town=pois').leversOff);
    expect(rowOf(plans, 'shop').every((plan) => plan.shop.front)).toBe(true);
    // A canopy stands on columns in its forecourt: no plinth, as every walled plan has.
    expect(rowOf(plans, 'canopy').every((plan) => plan.triangles.plinth.length === 0)).toBe(true);
  });

  it('plans the POI street, with `levers=-map-pois`, with no shop front and no canopy', () => {
    const { plans } = plannedTown(street, parseConfig('?town=pois&levers=-map-pois').leversOff);
    expect(rowOf(plans, 'shop').some((plan) => plan.shop.front)).toBe(false);
    expect(rowOf(plans, 'canopy').every((plan) => plan.triangles.plinth.length > 0)).toBe(true);
  });
});

describe('the realistic page’s `parked-cars` lever — #3278', () => {
  const town = neighbourhoodFixture();
  const top = REALISTIC_LADDER[0] as QualitySettings;
  /** The cars of the page's frame for `query` at `distance`, as `realistic-harness.ts` builds it. */
  // The lever changes no plan, so the town is planned once for every frame here.
  let planned: ReturnType<typeof plannedTown> | undefined;
  const carsAt = (query: string, distance: number) => {
    const config = parseConfig(query);
    planned ??= plannedTown(town, []);
    const { land, plans, urban } = planned;
    return rideFrame({
      profile: town.profile,
      origin: town.origin,
      distance,
      elapsed: 1,
      rung: top,
      peopleOff: true,
      parkedCarsOff: config.leversOff.includes('parked-cars') || config.delivery !== undefined,
      town: {
        corridor: town.corridor,
        land,
        buildings: mappedBuildingsOf(plans),
        lots: mappedTown(town.corridor, plans, urban),
      },
    }).parkedCars;
  };

  it('parks cars along the neighbourhood’s streets, and with the lever off parks none', () => {
    const product = [1_100, 1_900].map((at) => carsAt('?town=streets', at));
    for (const view of product) expect(view?.cars.length ?? 0).toBeGreaterThan(0);
    // The streets the route never touches are 50 m and more off it: cars at their kerbs.
    expect(product.some((view) => view?.cars.some((car) => car.spot === 'kerb'))).toBe(true);
    expect(carsAt('?town=streets&levers=-parked-cars', 1_100)).toBeUndefined();
    // A Delivery round's parked cars are its own: the page asks for none of these.
    expect(carsAt('?town=streets&delivery=3', 1_100)).toBeUndefined();
  });
});

describe('the realistic page’s `pacer` lever — #3283', () => {
  const town = neighbourhoodFixture();
  const top = REALISTIC_LADDER[0] as QualitySettings;
  // The lever changes no plan, so the town is planned once for every frame
  // here, and handed to each frame as the same objects, as `GameView` hands a
  // ride's frames them — #4441: built anew each frame, they missed every cache
  // kept on them, and the case ran past the default under the nightly's coverage.
  let planned: Parameters<typeof rideFrame>[0]['town'];
  /** The moving cars and the pacer of the page's frame for `query` at `distance`, as `realistic-harness.ts` builds it. */
  const frameAt = (query: string, distance: number) => {
    const config = parseConfig(query);
    if (planned === undefined) {
      const { land, plans, urban } = plannedTown(town, []);
      planned = {
        corridor: town.corridor,
        land,
        buildings: mappedBuildingsOf(plans),
        lots: mappedTown(town.corridor, plans, urban),
      };
    }
    return rideFrame({
      profile: town.profile,
      origin: town.origin,
      distance,
      elapsed: 1,
      rung: top,
      pacerOff: config.leversOff.includes('pacer'),
      town: planned,
    });
  };
  const places = Array.from({ length: 60 }, (_, index) => 900 + index * 20);

  it('draws no moving car beside the pacer, and with the lever off the free ride’s traffic in its place', () => {
    const withPacer = places.map((at) => frameAt('?town=streets', at));
    expect(withPacer.every((frame) => frame.movingCars === undefined)).toBe(true);
    // The control stops at the first frame with traffic (#4441).
    expect(
      places.some((at) => (frameAt('?town=streets&levers=-pacer', at).movingCars?.length ?? 0) > 0),
    ).toBe(true);
  });
});

describe('which parked cars of the page’s commercial street have their wheels — #3278', () => {
  const street = commercialStreetFixture();
  const top = REALISTIC_LADDER[0] as QualitySettings;

  it('gives them to the cars nearest the rider, on every frame of the street — the one beside the rider first', () => {
    const { land, plans, urban } = plannedTown(street, []);
    const town = {
      corridor: street.corridor,
      land,
      buildings: mappedBuildingsOf(plans),
      lots: mappedTown(street.corridor, plans, urban),
    };
    /** How many frames carried more cars in the near band than may have wheels: the cap at work. */
    let capped = 0;
    // The stretch of the page's street that has cars in the near band, 4 m a
    // frame: four frames to each cell the cars are planned for. Not the whole
    // 1 800 m at 2 m: that is 901 frames, and 8 s under the nightly's coverage.
    for (let distance = 1_000; distance <= 1_460; distance += 4) {
      const cars =
        rideFrame({
          profile: street.profile,
          origin: street.origin,
          distance,
          elapsed: 1,
          rung: top,
          peopleOff: true,
          town,
        }).parkedCars?.cars ?? [];
      const rider = drawnRoadPosition(street.profile, street.origin, distance);
      const off = (car: ParkedCar): number => Math.hypot(car.x - rider.x, car.z - rider.z);
      const inBand = cars.filter((car) => off(car) <= PARKED_CAR_NEAR_METRES);
      const near = cars.filter((car) => car.level === 'near');
      if (inBand.length > PARKED_CARS_NEAR_MAX) capped += 1;
      // As many with wheels as the cap and the band allow, and none outside the band.
      expect(near).toHaveLength(Math.min(inBand.length, PARKED_CARS_NEAR_MAX));
      for (const car of near) expect(inBand).toContain(car);
      // No car left on empty arches is nearer the rider than one with its wheels.
      const nearestBare = Math.min(...cars.filter((car) => car.level === 'far').map(off));
      for (const car of near) expect(off(car)).toBeLessThanOrEqual(nearestBare);
    }
    // The street has stretches with more cars about the rider than the cap: what the rule is for.
    expect(capped).toBeGreaterThan(0);
  });
});

describe('the realistic page’s `nearby-streets` lever — #2973', () => {
  const town = neighbourhoodFixture();
  const top = REALISTIC_LADDER[0] as QualitySettings;
  /** The page's town and a frame of it for `query`, as `realistic-harness.ts` builds them. */
  const page = (query: string) => {
    const config = parseConfig(query);
    const { land, plans, urban } = plannedTown(town, config.leversOff);
    const frame = rideFrame({
      profile: town.profile,
      origin: town.origin,
      distance: 1_500,
      elapsed: 1,
      rung: top,
      peopleOff: true,
      nearbyStreetsOff: config.leversOff.includes('nearby-streets'),
      town: {
        corridor: town.corridor,
        land,
        buildings: mappedBuildingsOf(plans),
        lots: mappedTown(town.corridor, plans, urban),
      },
    });
    return {
      plans,
      streets: frame.sideRoads.filter((road) => road.junction.source === 'street'),
    };
  };

  it('draws the streets off the route and drops the footprint the map draws over one', () => {
    const product = page('?town=streets');
    expect(product.streets.length).toBeGreaterThan(0);
    const control = page('?town=streets&levers=-nearby-streets');
    expect(control.streets).toEqual([]);
    expect(product.plans.length).toBe(control.plans.length - 1);
  });
});
