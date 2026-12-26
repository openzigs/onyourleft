// SPDX-License-Identifier: AGPL-3.0-or-later

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import {
  CITY_FAR_MOST,
  configQuery,
  countrysideWithLevers,
  DEFAULT_CONFIG,
  facadeTrimsWithLevers,
  firPrepassWithLevers,
  nearTreeFadeWithLevers,
  archetypePorchesWithLevers,
  buildingTypesWithLevers,
  commercialArchetypesWithLevers,
  dormerVariantsWithLevers,
  houseArchetypesWithLevers,
  inferredBarnsWithLevers,
  inferredCommercialWithLevers,
  mappedPoisWithLevers,
  inferredOutbuildingsWithLevers,
  mappedPaintWithLevers,
  landmarkChurchesWithLevers,
  houseStylesWithLevers,
  landmarkCivicWithLevers,
  mappedRoofShapeWithLevers,
  roofVariantsWithLevers,
  shopApronsWithLevers,
  facadeKitWithLevers,
  LAYERS,
  LEVERS,
  lookWithLevers,
  parseConfig,
  percentiles,
  rungWithLevers,
  rungWithPixels,
  SMOOTHINGS,
  seasonWithLevers,
  decorationsWithConfig,
  PROBE_DECORATIONS,
  surfacesWithLevers,
  roadsideWithLevers,
  litterWithLevers,
  chainLinkWithLevers,
  townWithChainLink,
  treesWithLevers,
  splitRoofsWithLevers,
  startYearWithLevers,
  steeplesWithLevers,
  urbanClassWithLevers,
  windowRevealsWithLevers,
  overhangShadowsWithLevers,
  weatheringWithLevers,
  windowRoomsWithLevers,
  lotRealismWithLevers,
} from './config';
import { ANCHOR_KINDS, HOLIDAY_DECORATIONS } from '../../src/game/decorations';
import { PLACES } from '../../src/demo/synthetic-road';
import { REALISTIC_TREE_SETS, REALISTIC_TREES_DEFAULT } from '../../src/game/realistic-assets';
import {
  capRenderScale,
  deviceRung,
  EDGE_SMOOTHINGS,
  QUALITY_LADDER,
  REALISTIC_LADDER,
  type QualitySettings,
} from '../../src/game/quality';
import { MAPPED_BUILDING_MAX } from '../../src/game/realistic-budget';

describe('the realistic page’s configuration — ADR 0026 D-12', () => {
  it('rides the realistic world with the ladder running when given no query', () => {
    expect(parseConfig('')).toEqual(DEFAULT_CONFIG);
    expect(DEFAULT_CONFIG.world).toBe('realistic');
    expect(DEFAULT_CONFIG.ladder).toBe(true);
  });

  it('reads every parameter', () => {
    expect(
      parseConfig(
        '?world=stylised&rung=1&ladder=0&seconds=60&soak=20&at=900&panel=0&layers=-water,-sky&levers=-texture-bias&facing=sun&town=mixed',
      ),
    ).toEqual({
      world: 'stylised',
      rung: 1,
      ladder: false,
      seconds: 60,
      soakMinutes: 20,
      at: 900,
      panel: false,
      layersOff: ['sky', 'water'],
      leversOff: ['texture-bias'],
      facing: 'sun',
      town: 'mixed',
      route: undefined,
      date: undefined,
      decorations: undefined,
      place: undefined,
    });
  });

  it('rides the village road only when asked, refuses any other, and never beside a town — #1559', () => {
    expect(parseConfig('').route).toBeUndefined();
    expect(parseConfig('?route=village').route).toBe('village');
    expect(configQuery(parseConfig('?route=village&at=820&panel=0&ladder=0'))).toBe(
      '?ladder=0&at=820&panel=0&route=village',
    );
    // A typo would otherwise ride the valley road under the village's name.
    expect(() => parseConfig('?route=villages')).toThrow(/route is one of village/);
    expect(() => parseConfig('?route=')).toThrow(/route is one of village/);
    // Two roads named at once would measure one under the other's name.
    expect(() => parseConfig('?route=village&town=mixed')).toThrow(/route and town/);
    expect(() => parseConfig('?town=richmond&route=village')).toThrow(/route and town/);
    // The village road turns to the sun as the default one does.
    expect(parseConfig('?route=village&facing=sun').facing).toBe('sun');
    // #1996: the out-and-back, for the turning point's frames, and no
    // nearer spelling of it.
    expect(parseConfig('?route=out-and-back').route).toBe('out-and-back');
    expect(configQuery(parseConfig('?route=out-and-back&at=1475'))).toBe(
      '?at=1475&route=out-and-back',
    );
    expect(() => parseConfig('?route=out-back')).toThrow(/route is one of village, out-and-back/);
    // #3279: the road signs' road.
    expect(parseConfig('?route=signs').route).toBe('signs');
    expect(() => parseConfig('?route=out-and-back&town=mixed')).toThrow(/route and town/);
  });

  it('rides a turnaround at one point as sharp as asked, and refuses a turn of no hand or no road — #4703', () => {
    expect(parseConfig('?route=reversal').route).toBe('reversal');
    expect(parseConfig('?route=reversal').turn).toBeUndefined();
    expect(parseConfig('?route=reversal&turn=163').turn).toBe(163);
    expect(parseConfig('?route=reversal&turn=-163').turn).toBe(-163);
    expect(configQuery(parseConfig('?route=reversal&turn=163&at=966'))).toBe(
      '?at=966&route=reversal&turn=163',
    );
    for (const turn of ['', '180', '-180', '89', '172.5', 'left', '0163', '-0163']) {
      expect(() => parseConfig(`?route=reversal&turn=${turn}`), turn).toThrow(/turn is whole/);
    }
    expect(() => parseConfig('?turn=163')).toThrow(/ask for both/);
    expect(() => parseConfig('?route=out-and-back&turn=163')).toThrow(/ask for both/);
    expect(() => parseConfig('?route=reversal&town=mixed')).toThrow(/route and town/);
  });

  it('rides through the mixed town only when asked, and refuses any other — #1581', () => {
    expect(parseConfig('').town).toBeUndefined();
    expect(parseConfig('?town=mixed').town).toBe('mixed');
    expect(configQuery(parseConfig('?town=mixed&at=1200'))).toBe('?at=1200&town=mixed');
    expect(() => parseConfig('?town=rows')).toThrow(/town is one of mixed/);
    // #1585: the Richmond street, models beside extrusions.
    expect(parseConfig('?town=richmond').town).toBe('richmond');
    // #1542: the countryside, for its levers.
    expect(parseConfig('?town=countryside').town).toBe('countryside');
    // #1635: the terraced street, with `-urban-class` its control.
    expect(parseConfig('?town=terrace').town).toBe('terrace');
    expect(configQuery(parseConfig('?town=countryside&levers=-land-planting'))).toBe(
      '?levers=-land-planting&town=countryside',
    );
    // #1637: the city centre's street, whose before is its urban class off.
    expect(parseConfig('?town=city-street').town).toBe('city-street');
    expect(configQuery(parseConfig('?town=city-street&levers=-urban-class'))).toBe(
      '?levers=-urban-class&town=city-street',
    );
    // #1636: a city centre, for its shop fronts and its tower.
    expect(parseConfig('?town=city').town).toBe('city');
    expect(configQuery(parseConfig('?town=city&at=1430'))).toBe('?at=1430&town=city');
    // #4643: open country with a city a long way off.
    expect(parseConfig('?town=skyline').town).toBe('skyline');
    expect(configQuery(parseConfig('?town=skyline&at=300'))).toBe('?at=300&town=skyline');
    // #1782: the street of houses, whose before is its archetypes off.
    expect(parseConfig('?town=houses').town).toBe('houses');
    expect(configQuery(parseConfig('?town=houses&levers=-house-archetypes'))).toBe(
      `?levers=${encodeURIComponent('-house-archetypes')}&town=houses`,
    );
  });

  it('rides the street of houses through #1782’s fixture, which is where it is wired', () => {
    const harness = readFileSync(
      fileURLToPath(new URL('../realistic-harness.ts', import.meta.url)),
      'utf8',
    );
    expect(harness).toMatch(/config\.town === 'houses'\s*\?\s*houseStreetFixture\(latitude\)/);
  });

  it('rides the commercial street through #1783’s fixture, which is where it is wired', () => {
    expect(parseConfig('?town=commercial').town).toBe('commercial');
    const harness = readFileSync(
      fileURLToPath(new URL('../realistic-harness.ts', import.meta.url)),
      'utf8',
    );
    expect(harness).toMatch(
      /config\.town === 'commercial'\s*\?\s*commercialStreetFixture\(latitude\)/,
    );
  });

  it('rides the city centre through #1636’s fixture, which is where it is wired', () => {
    const harness = readFileSync(
      fileURLToPath(new URL('../realistic-harness.ts', import.meta.url)),
      'utf8',
    );
    expect(harness).toContain("config.town === 'city'");
    expect(harness).toContain('? cityCentreFixture(latitude)');
    // #1637's own city centre, for its street and terraced blocks.
    expect(harness).toContain("config.town === 'city-street'");
    expect(harness).toContain('? cityStreetscapeFixture(latitude)');
  });

  it('takes a candidate city cap beside a town, and refuses one that adds nothing or has no town — #1638', () => {
    expect(DEFAULT_CONFIG.cityFar).toBeUndefined();
    expect(parseConfig('?town=city').cityFar).toBeUndefined();
    expect(parseConfig('?town=city&cityfar=72').cityFar).toBe(72);
    expect(parseConfig(`?town=city&cityfar=${String(CITY_FAR_MOST)}`).cityFar).toBe(CITY_FAR_MOST);
    expect(configQuery(parseConfig('?town=city&at=1500&cityfar=72'))).toBe(
      '?at=1500&town=city&cityfar=72',
    );
    expect(CITY_FAR_MOST).toBe(4 * MAPPED_BUILDING_MAX);
    for (const bad of ['36', '0', '-72', '72.5', 'lots', '', String(CITY_FAR_MOST + 1)]) {
      expect(() => parseConfig(`?town=city&cityfar=${bad}`), bad).toThrow(
        /cityfar is a whole number from 37 to 144/,
      );
    }
    expect(() => parseConfig('?cityfar=72')).toThrow(/name town=city/);
    expect(() => parseConfig('?route=village&cityfar=72')).toThrow(/name town=city/);
    // A town with no city-centre run has no far box to take: refused, not drawn as the 36.
    for (const town of ['mixed', 'richmond', 'countryside', 'terrace']) {
      expect(() => parseConfig(`?town=${town}&cityfar=72`), town).toThrow(/name town=city/);
    }
  });

  it('hands the candidate to the town’s index, which is where it is wired — #1638', () => {
    const harness = readFileSync(
      fileURLToPath(new URL('../realistic-harness.ts', import.meta.url)),
      'utf8',
    );
    expect(harness).toContain('buildings: mappedBuildingsOf(plans, config.cityFar)');
  });

  it('switches #1542’s three changes off one by one, and none unless asked', () => {
    expect(countrysideWithLevers(parseConfig('').leversOff)).toEqual([]);
    expect(countrysideWithLevers(parseConfig('?levers=-air,-crag').leversOff)).toEqual([]);
    expect(countrysideWithLevers(parseConfig('?levers=-land-planting').leversOff)).toEqual([
      'planting',
    ]);
    expect(countrysideWithLevers(parseConfig('?levers=-land-boundaries').leversOff)).toEqual([
      'boundaries',
    ]);
    expect(countrysideWithLevers(parseConfig('?levers=-ground-clutter').leversOff)).toEqual([
      'clutter',
    ]);
    expect(
      countrysideWithLevers(
        parseConfig('?levers=-ground-clutter,-land-planting,-land-boundaries').leversOff,
      ),
    ).toEqual(['planting', 'boundaries', 'clutter']);
    // The owner's ruling of 2026-10-24: the broken roadside and the small stones.
    expect(countrysideWithLevers(parseConfig('?levers=-hedge-breaks').leversOff)).toEqual([
      'hedge-breaks',
    ]);
    expect(countrysideWithLevers(parseConfig('?levers=-small-stones').leversOff)).toEqual([
      'small-stones',
    ]);
  });

  it('turns the route towards the sun or away from it only when asked — #702', () => {
    expect(parseConfig('').facing).toBeUndefined();
    expect(parseConfig('?facing=sun').facing).toBe('sun');
    expect(parseConfig('?facing=away').facing).toBe('away');
    // A typo would otherwise hold the unturned route under the name of a turned one.
    expect(() => parseConfig('?facing=south-west')).toThrow(/facing is one of sun, away/);
    expect(() => parseConfig('?facing=')).toThrow(/facing is one of sun, away/);
  });

  it('switches off each of #619’s levers by name, once, in a fixed order, and refuses any other', () => {
    for (const lever of LEVERS) {
      expect(parseConfig(`?levers=-${lever}`).leversOff).toEqual([lever]);
    }
    expect(parseConfig('?levers=-texture-bias,-foliage-order,-texture-bias').leversOff).toEqual([
      'foliage-order',
      'texture-bias',
    ]);
    // #622's by-eye lever, in the same list.
    expect(parseConfig('?levers=-texture-bias,-air').leversOff).toEqual(['air', 'texture-bias']);
    // #1274's, the steep bank's rock face against the scree it wore before.
    expect(LEVERS).toContain('crag');
    expect(parseConfig('?levers=-crag,-air').leversOff).toEqual(['air', 'crag']);
    // #1294's, the generated firs against the scans they replaced.
    expect(LEVERS).toContain('generated-conifers');
    expect(parseConfig('?levers=-texture-bias,-generated-conifers').leversOff).toEqual([
      'generated-conifers',
      'texture-bias',
    ]);
    // #1534's, the villages' ground left wooded.
    expect(LEVERS).toContain('settlement-clearing');
    expect(parseConfig('?levers=-settlement-clearing').leversOff).toEqual(['settlement-clearing']);
    expect(parseConfig('').leversOff).toEqual([]);
    expect(() => parseConfig('?levers=-texture')).toThrow(/levers is a comma-separated list/);
    expect(() => parseConfig('?levers=texture-bias')).toThrow(/levers is a comma-separated list/);
  });

  it('draws the sky last, as the product does, unless #4750’s lever draws it first, and hands that to the page', () => {
    expect(LEVERS).toContain('sky-last');
    expect(parseConfig('').leversOff).not.toContain('sky-last');
    expect(parseConfig('?levers=-sky-last,-foliage-order').leversOff).toEqual([
      'foliage-order',
      'sky-last',
    ]);
    // Read as text: the harness is a page entry that cannot be imported.
    // Deleting the call, or losing its `!`, leaves the parse green.
    const harness = readFileSync(
      fileURLToPath(new URL('../realistic-harness.ts', import.meta.url)),
      'utf8',
    );
    expect(harness).toContain("skyDrawnLastOf(view, !config.leversOff.includes('sky-last'));");
  });

  it('builds the mapped windows’ reveals, as the product does, unless #1659’s lever takes them out', () => {
    expect(LEVERS).toContain('window-reveals');
    expect(windowRevealsWithLevers([])).toBe(true);
    // No OTHER lever touches them.
    expect(windowRevealsWithLevers(LEVERS.filter((lever) => lever !== 'window-reveals'))).toBe(
      true,
    );
    expect(windowRevealsWithLevers(parseConfig('?levers=-window-reveals').leversOff)).toBe(false);
    expect(configQuery(parseConfig('?town=mixed&levers=-window-reveals'))).toBe(
      `?levers=${encodeURIComponent('-window-reveals')}&town=mixed`,
    );
  });

  it('hands the parsed lever to the owner’s page, which is where it is wired — #1659', () => {
    // Read as text, as early.test.ts reads the HTML: the harness is a page
    // entry that cannot be imported. Deleting the call leaves the parse green.
    const harness = readFileSync(
      fileURLToPath(new URL('../realistic-harness.ts', import.meta.url)),
      'utf8',
    );
    expect(harness).toContain('windowRevealsOf(view, windowRevealsWithLevers(config.leversOff));');
  });

  it('builds the mapped walls’ overhang shadows, as the product does, unless #1658’s lever takes them out', () => {
    expect(LEVERS).toContain('overhang-shadows');
    expect(overhangShadowsWithLevers([])).toBe(true);
    // No OTHER lever touches them.
    expect(overhangShadowsWithLevers(LEVERS.filter((lever) => lever !== 'overhang-shadows'))).toBe(
      true,
    );
    expect(overhangShadowsWithLevers(parseConfig('?levers=-overhang-shadows').leversOff)).toBe(
      false,
    );
    // And #1659's lever is not this one.
    expect(windowRevealsWithLevers(parseConfig('?levers=-overhang-shadows').leversOff)).toBe(true);
  });

  it('hands #1658’s parsed lever to the owner’s page, which is where it is wired', () => {
    const harness = readFileSync(
      fileURLToPath(new URL('../realistic-harness.ts', import.meta.url)),
      'utf8',
    );
    expect(harness).toContain(
      'overhangShadowsOf(view, overhangShadowsWithLevers(config.leversOff));',
    );
  });

  it('builds the mapped facades’ weathering, as the product does, unless #1661’s lever takes it out', () => {
    expect(LEVERS).toContain('weathering');
    expect(weatheringWithLevers([])).toBe(true);
    // No OTHER lever touches it.
    expect(weatheringWithLevers(LEVERS.filter((lever) => lever !== 'weathering'))).toBe(true);
    expect(weatheringWithLevers(parseConfig('?levers=-weathering').leversOff)).toBe(false);
    expect(configQuery(parseConfig('?town=mixed&levers=-weathering'))).toBe(
      `?levers=${encodeURIComponent('-weathering')}&town=mixed`,
    );
    // And #1658's and #1659's levers are not this one.
    expect(overhangShadowsWithLevers(parseConfig('?levers=-weathering').leversOff)).toBe(true);
    expect(windowRevealsWithLevers(parseConfig('?levers=-weathering').leversOff)).toBe(true);
  });

  it('hands #1661’s parsed lever to the owner’s page, which is where it is wired', () => {
    const harness = readFileSync(
      fileURLToPath(new URL('../realistic-harness.ts', import.meta.url)),
      'utf8',
    );
    expect(harness).toContain('weatheringOf(view, weatheringWithLevers(config.leversOff));');
  });

  it('builds the rooms behind mapped glass, as the product does, unless #1662’s lever takes them out', () => {
    expect(LEVERS).toContain('window-rooms');
    expect(windowRoomsWithLevers([])).toBe(true);
    // No OTHER lever touches it.
    expect(windowRoomsWithLevers(LEVERS.filter((lever) => lever !== 'window-rooms'))).toBe(true);
    expect(windowRoomsWithLevers(parseConfig('?levers=-window-rooms').leversOff)).toBe(false);
    expect(configQuery(parseConfig('?town=mixed&levers=-window-rooms'))).toBe(
      `?levers=${encodeURIComponent('-window-rooms')}&town=mixed`,
    );
    // And #1659's and #1661's levers are not this one.
    expect(windowRevealsWithLevers(parseConfig('?levers=-window-rooms').leversOff)).toBe(true);
    expect(weatheringWithLevers(parseConfig('?levers=-window-rooms').leversOff)).toBe(true);
  });

  it('hands #1662’s parsed lever to the owner’s page, which is where it is wired', () => {
    const harness = readFileSync(
      fileURLToPath(new URL('../realistic-harness.ts', import.meta.url)),
      'utf8',
    );
    expect(harness).toContain('windowRoomsOf(view, windowRoomsWithLevers(config.leversOff));');
  });

  it('builds the mapped facades’ trims, as the product does, unless #1663’s lever takes them out', () => {
    expect(LEVERS).toContain('facade-trims');
    expect(facadeTrimsWithLevers([])).toBe(true);
    // No OTHER lever touches it.
    expect(facadeTrimsWithLevers(LEVERS.filter((lever) => lever !== 'facade-trims'))).toBe(true);
    expect(facadeTrimsWithLevers(parseConfig('?levers=-facade-trims').leversOff)).toBe(false);
    expect(configQuery(parseConfig('?town=mixed&levers=-facade-trims'))).toBe(
      `?levers=${encodeURIComponent('-facade-trims')}&town=mixed`,
    );
    // And #1661's lever is not this one.
    expect(weatheringWithLevers(parseConfig('?levers=-facade-trims').leversOff)).toBe(true);
  });

  it('hands #1663’s parsed lever to the owner’s page, which is where it is wired', () => {
    const harness = readFileSync(
      fileURLToPath(new URL('../realistic-harness.ts', import.meta.url)),
      'utf8',
    );
    expect(harness).toContain('facadeTrimsOf(view, facadeTrimsWithLevers(config.leversOff));');
  });

  it('builds the lots’ weathering and rooms, as the product does, unless #1665’s lever takes them out', () => {
    expect(LEVERS).toContain('lot-realism');
    expect(lotRealismWithLevers([])).toBe(true);
    // No OTHER lever touches it.
    expect(lotRealismWithLevers(LEVERS.filter((lever) => lever !== 'lot-realism'))).toBe(true);
    expect(lotRealismWithLevers(parseConfig('?levers=-lot-realism').leversOff)).toBe(false);
    expect(configQuery(parseConfig('?route=village&levers=-lot-realism'))).toBe(
      `?levers=${encodeURIComponent('-lot-realism')}&route=village`,
    );
    // And #1661's and #1662's levers, the mapped facades', are not this one.
    expect(weatheringWithLevers(parseConfig('?levers=-lot-realism').leversOff)).toBe(true);
    expect(windowRoomsWithLevers(parseConfig('?levers=-lot-realism').leversOff)).toBe(true);
  });

  it('hands #1665’s parsed lever to the owner’s page, which is where it is wired', () => {
    const harness = readFileSync(
      fileURLToPath(new URL('../realistic-harness.ts', import.meta.url)),
      'utf8',
    );
    expect(harness).toContain('lotRealismOf(view, lotRealismWithLevers(config.leversOff));');
  });

  it('plans the town with its urban class, as the press does, unless #1634’s lever takes it out', () => {
    expect(LEVERS).toContain('urban-class');
    expect(urbanClassWithLevers([])).toBe(true);
    // No OTHER lever touches it.
    expect(urbanClassWithLevers(LEVERS.filter((lever) => lever !== 'urban-class'))).toBe(true);
    expect(urbanClassWithLevers(parseConfig('?levers=-urban-class').leversOff)).toBe(false);
    expect(configQuery(parseConfig('?town=mixed&levers=-urban-class'))).toBe(
      `?levers=${encodeURIComponent('-urban-class')}&town=mixed`,
    );
    // Wired where the harness plans the town, read as text as #1659's lever is above. Since
    // #1660 the harness plans it in `town.ts`, which `town.test.ts` reads by its plans.
    const harness = readFileSync(
      fileURLToPath(new URL('../realistic-harness.ts', import.meta.url)),
      'utf8',
    );
    expect(harness).toContain('plannedTown(mixed, config.leversOff)');
    const town = readFileSync(fileURLToPath(new URL('./town.ts', import.meta.url)), 'utf8');
    expect(town).toContain('const urban = urbanClassWithLevers(leversOff)');
    expect(town).toMatch(/FOOTPRINT_MAX_VERTICES,\s+urban,/);
  });

  it('gives the houses their archetypes, as the product does, unless #1782’s lever takes them out', () => {
    expect(LEVERS).toContain('house-archetypes');
    expect(houseArchetypesWithLevers([])).toBe(true);
    // No OTHER lever touches it.
    expect(houseArchetypesWithLevers(LEVERS.filter((lever) => lever !== 'house-archetypes'))).toBe(
      true,
    );
    expect(houseArchetypesWithLevers(parseConfig('?levers=-house-archetypes').leversOff)).toBe(
      false,
    );
  });

  it('gives the archetypes their roof variants, as the product does, unless #1785’s lever takes them out', () => {
    expect(LEVERS).toContain('roof-variants');
    expect(roofVariantsWithLevers([])).toBe(true);
    // No OTHER lever touches it.
    expect(roofVariantsWithLevers(LEVERS.filter((lever) => lever !== 'roof-variants'))).toBe(true);
    expect(roofVariantsWithLevers(parseConfig('?levers=-roof-variants').leversOff)).toBe(false);
    expect(configQuery(parseConfig('?town=houses&levers=-roof-variants'))).toBe(
      `?levers=${encodeURIComponent('-roof-variants')}&town=houses`,
    );
  });

  it('gives the archetypes their dormers, as the product does, unless #1786’s lever takes them out', () => {
    expect(LEVERS).toContain('dormer-variants');
    expect(dormerVariantsWithLevers([])).toBe(true);
    // No OTHER lever touches it.
    expect(dormerVariantsWithLevers(LEVERS.filter((lever) => lever !== 'dormer-variants'))).toBe(
      true,
    );
    expect(dormerVariantsWithLevers(parseConfig('?levers=-dormer-variants').leversOff)).toBe(false);
    expect(configQuery(parseConfig('?town=houses&levers=-dormer-variants'))).toBe(
      `?levers=${encodeURIComponent('-dormer-variants')}&town=houses`,
    );
  });

  it('gives the archetypes their porches and eaves, as the product does, unless #1784’s lever takes them out', () => {
    expect(LEVERS).toContain('archetype-porches');
    expect(archetypePorchesWithLevers([])).toBe(true);
    // No OTHER lever touches it.
    expect(
      archetypePorchesWithLevers(LEVERS.filter((lever) => lever !== 'archetype-porches')),
    ).toBe(true);
    expect(archetypePorchesWithLevers(parseConfig('?levers=-archetype-porches').leversOff)).toBe(
      false,
    );
    expect(configQuery(parseConfig('?town=houses&levers=-archetype-porches'))).toBe(
      `?levers=${encodeURIComponent('-archetype-porches')}&town=houses`,
    );
  });

  it('gives the commercial footprints their archetypes, as the product does, unless #1783’s lever takes them out', () => {
    expect(LEVERS).toContain('commercial-archetypes');
    expect(commercialArchetypesWithLevers([])).toBe(true);
    // No OTHER lever touches it.
    expect(
      commercialArchetypesWithLevers(LEVERS.filter((lever) => lever !== 'commercial-archetypes')),
    ).toBe(true);
    expect(
      commercialArchetypesWithLevers(parseConfig('?levers=-commercial-archetypes').leversOff),
    ).toBe(false);
    expect(configQuery(parseConfig('?town=commercial&levers=-commercial-archetypes'))).toBe(
      `?levers=${encodeURIComponent('-commercial-archetypes')}&town=commercial`,
    );
  });

  it('lays an apron before each mapped shop, as the product does, unless #2848’s lever takes it out', () => {
    expect(LEVERS).toContain('shop-aprons');
    expect(shopApronsWithLevers([])).toBe(true);
    // No OTHER lever touches it.
    expect(shopApronsWithLevers(LEVERS.filter((lever) => lever !== 'shop-aprons'))).toBe(true);
    expect(shopApronsWithLevers(parseConfig('?levers=-shop-aprons').leversOff)).toBe(false);
    expect(configQuery(parseConfig('?town=commercial&levers=-shop-aprons'))).toBe(
      `?levers=${encodeURIComponent('-shop-aprons')}&town=commercial`,
    );
  });

  it('draws each footprint as its mapped type says, as the product does, unless #1791’s lever takes it out', () => {
    expect(LEVERS).toContain('building-type');
    expect(buildingTypesWithLevers([])).toBe(true);
    // No OTHER lever touches it.
    expect(buildingTypesWithLevers(LEVERS.filter((lever) => lever !== 'building-type'))).toBe(true);
    expect(buildingTypesWithLevers(parseConfig('?levers=-building-type').leversOff)).toBe(false);
    expect(configQuery(parseConfig('?town=typed&levers=-building-type'))).toBe(
      `?levers=${encodeURIComponent('-building-type')}&town=typed`,
    );
  });

  it('gives each mapped place of worship its steeple, as the product does, unless #2021’s lever takes it out', () => {
    expect(LEVERS).toContain('steeples');
    expect(steeplesWithLevers([])).toBe(true);
    // No OTHER lever touches it.
    expect(steeplesWithLevers(LEVERS.filter((lever) => lever !== 'steeples'))).toBe(true);
    expect(steeplesWithLevers(parseConfig('?levers=-steeples').leversOff)).toBe(false);
    expect(configQuery(parseConfig('?town=typed&levers=-steeples'))).toBe(
      `?levers=${encodeURIComponent('-steeples')}&town=typed`,
    );
  });

  it('infers an untagged footprint a garage or a shed, as the product does, unless #2023’s lever takes it out', () => {
    expect(LEVERS).toContain('inferred-outbuildings');
    expect(inferredOutbuildingsWithLevers([])).toBe(true);
    // No OTHER lever touches it.
    expect(
      inferredOutbuildingsWithLevers(LEVERS.filter((lever) => lever !== 'inferred-outbuildings')),
    ).toBe(true);
    expect(
      inferredOutbuildingsWithLevers(parseConfig('?levers=-inferred-outbuildings').leversOff),
    ).toBe(false);
    expect(configQuery(parseConfig('?town=untagged&levers=-inferred-outbuildings'))).toBe(
      `?levers=${encodeURIComponent('-inferred-outbuildings')}&town=untagged`,
    );
  });

  it('infers an untagged rural footprint a barn, as the product does, unless #2024’s lever takes it out', () => {
    expect(LEVERS).toContain('inferred-barns');
    expect(inferredBarnsWithLevers([])).toBe(true);
    // No OTHER lever touches it.
    expect(inferredBarnsWithLevers(LEVERS.filter((lever) => lever !== 'inferred-barns'))).toBe(
      true,
    );
    expect(inferredBarnsWithLevers(parseConfig('?levers=-inferred-barns').leversOff)).toBe(false);
    expect(configQuery(parseConfig('?town=untagged&levers=-inferred-barns'))).toBe(
      `?levers=${encodeURIComponent('-inferred-barns')}&town=untagged`,
    );
  });

  it('infers a big untagged footprint on a main street commercial, as the product does, unless #2026’s lever takes it out', () => {
    expect(LEVERS).toContain('inferred-commercial');
    expect(inferredCommercialWithLevers([])).toBe(true);
    // No OTHER lever touches it.
    expect(
      inferredCommercialWithLevers(LEVERS.filter((lever) => lever !== 'inferred-commercial')),
    ).toBe(true);
    expect(
      inferredCommercialWithLevers(parseConfig('?levers=-inferred-commercial').leversOff),
    ).toBe(false);
    expect(configQuery(parseConfig('?town=untagged&levers=-inferred-commercial'))).toBe(
      `?levers=${encodeURIComponent('-inferred-commercial')}&town=untagged`,
    );
  });

  it('reads the map’s POIs into its footprints, as the product does, unless #2975’s lever takes them out', () => {
    expect(LEVERS).toContain('map-pois');
    expect(mappedPoisWithLevers([])).toBe(true);
    // No OTHER lever touches it.
    expect(mappedPoisWithLevers(LEVERS.filter((lever) => lever !== 'map-pois'))).toBe(true);
    expect(mappedPoisWithLevers(parseConfig('?levers=-map-pois').leversOff)).toBe(false);
    expect(configQuery(parseConfig('?town=pois&levers=-map-pois'))).toBe(
      `?levers=${encodeURIComponent('-map-pois')}&town=pois`,
    );
  });

  it('rides the POI street through #2975’s fixture, which is where it is wired', () => {
    expect(parseConfig('?town=pois').town).toBe('pois');
    const harness = readFileSync(
      fileURLToPath(new URL('../realistic-harness.ts', import.meta.url)),
      'utf8',
    );
    expect(harness).toMatch(/config\.town === 'pois'\s*\?\s*poiStreetFixture\(latitude\)/);
  });

  it('rides the road of three settings through #3287’s fixture, which is where it is wired', () => {
    expect(parseConfig('?town=settings&world=stylised&at=1300').town).toBe('settings');
    expect(configQuery(parseConfig('?town=settings'))).toBe('?town=settings');
    const harness = readFileSync(
      fileURLToPath(new URL('../realistic-harness.ts', import.meta.url)),
      'utf8',
    );
    expect(harness).toMatch(/config\.town === 'settings'\s*\?\s*settingsFixture\(latitude\)/);
  });

  it('rides the untagged street through #2023’s fixture, which is where it is wired', () => {
    expect(parseConfig('?town=untagged').town).toBe('untagged');
    const harness = readFileSync(
      fileURLToPath(new URL('../realistic-harness.ts', import.meta.url)),
      'utf8',
    );
    expect(harness).toMatch(/config\.town === 'untagged'\s*\?\s*untaggedStreetFixture\(latitude\)/);
  });

  it('rides the typed street through #1791’s fixture, which is where it is wired', () => {
    expect(parseConfig('?town=typed').town).toBe('typed');
    const harness = readFileSync(
      fileURLToPath(new URL('../realistic-harness.ts', import.meta.url)),
      'utf8',
    );
    expect(harness).toMatch(/config\.town === 'typed'\s*\?\s*typedStreetFixture\(latitude\)/);
  });

  it('reads the mapped roof and storey tags, as the product does, unless #1790’s lever takes them out', () => {
    expect(LEVERS).toContain('mapped-roof-shape');
    expect(mappedRoofShapeWithLevers([])).toBe(true);
    // No OTHER lever touches it.
    expect(mappedRoofShapeWithLevers(LEVERS.filter((lever) => lever !== 'mapped-roof-shape'))).toBe(
      true,
    );
    expect(mappedRoofShapeWithLevers(parseConfig('?levers=-mapped-roof-shape').leversOff)).toBe(
      false,
    );
    expect(configQuery(parseConfig('?town=roofs&levers=-mapped-roof-shape'))).toBe(
      `?levers=${encodeURIComponent('-mapped-roof-shape')}&town=roofs`,
    );
  });

  it('paints and clads the mapped buildings from their tags, as the product does, unless #1792’s lever takes it out', () => {
    expect(LEVERS).toContain('mapped-paint');
    expect(mappedPaintWithLevers([])).toBe(true);
    // No OTHER lever touches it.
    expect(mappedPaintWithLevers(LEVERS.filter((lever) => lever !== 'mapped-paint'))).toBe(true);
    expect(mappedPaintWithLevers(parseConfig('?levers=-mapped-paint').leversOff)).toBe(false);
    expect(configQuery(parseConfig('?town=painted&levers=-mapped-paint'))).toBe(
      `?levers=${encodeURIComponent('-mapped-paint')}&town=painted`,
    );
  });

  it('rides the painted street through #1792’s fixture, which is where it is wired', () => {
    expect(parseConfig('?town=painted').town).toBe('painted');
    const harness = readFileSync(
      fileURLToPath(new URL('../realistic-harness.ts', import.meta.url)),
      'utf8',
    );
    expect(harness).toMatch(
      /config\.town === 'painted'\s*\?\s*mappedPaintStreetFixture\(latitude\)/,
    );
  });

  it('narrows a mapped house’s archetype by its start year, as the product does, unless #1793’s lever takes it out', () => {
    expect(LEVERS).toContain('start-year');
    expect(startYearWithLevers([])).toBe(true);
    // No OTHER lever touches it.
    expect(startYearWithLevers(LEVERS.filter((lever) => lever !== 'start-year'))).toBe(true);
    expect(startYearWithLevers(parseConfig('?levers=-start-year').leversOff)).toBe(false);
    expect(configQuery(parseConfig('?town=dated&levers=-start-year'))).toBe(
      `?levers=${encodeURIComponent('-start-year')}&town=dated`,
    );
  });

  it('rides the dated road through #1793’s fixture, which is where it is wired', () => {
    expect(parseConfig('?town=dated').town).toBe('dated');
    const harness = readFileSync(
      fileURLToPath(new URL('../realistic-harness.ts', import.meta.url)),
      'utf8',
    );
    expect(harness).toMatch(/config\.town === 'dated'\s*\?\s*datedStreetFixture\(latitude\)/);
  });

  it('draws each mapped place of worship as a church, as the product does, unless #1794’s lever takes it out', () => {
    expect(LEVERS).toContain('landmark-churches');
    expect(landmarkChurchesWithLevers([])).toBe(true);
    // No OTHER lever touches it.
    expect(
      landmarkChurchesWithLevers(LEVERS.filter((lever) => lever !== 'landmark-churches')),
    ).toBe(true);
    expect(landmarkChurchesWithLevers(parseConfig('?levers=-landmark-churches').leversOff)).toBe(
      false,
    );
    expect(configQuery(parseConfig('?town=churches&levers=-landmark-churches'))).toBe(
      `?levers=${encodeURIComponent('-landmark-churches')}&town=churches`,
    );
  });

  it('chooses each footprint’s house model by its setting, as the product does, unless #3251’s lever takes it out', () => {
    expect(LEVERS).toContain('house-styles');
    expect(houseStylesWithLevers([])).toBe(true);
    // No OTHER lever touches it.
    expect(houseStylesWithLevers(LEVERS.filter((lever) => lever !== 'house-styles'))).toBe(true);
    expect(houseStylesWithLevers(parseConfig('?levers=-house-styles').leversOff)).toBe(false);
    expect(configQuery(parseConfig('?town=richmond&levers=-house-styles'))).toBe(
      `?levers=${encodeURIComponent('-house-styles')}&town=richmond`,
    );
  });

  it('wraps a town’s shops, offices and terraces in the downtown kit, as the product does, unless #3334’s lever takes it out', () => {
    expect(LEVERS).toContain('facade-kit');
    expect(facadeKitWithLevers([])).toBe(true);
    // No OTHER lever touches it.
    expect(facadeKitWithLevers(LEVERS.filter((lever) => lever !== 'facade-kit'))).toBe(true);
    expect(facadeKitWithLevers(parseConfig('?levers=-facade-kit').leversOff)).toBe(false);
    expect(configQuery(parseConfig('?town=terrace&levers=-facade-kit'))).toBe(
      `?levers=${encodeURIComponent('-facade-kit')}&town=terrace`,
    );
  });

  it('draws each mapped town hall and school as itself, as the product does, unless #1795’s lever takes it out', () => {
    expect(LEVERS).toContain('landmark-civic');
    expect(landmarkCivicWithLevers([])).toBe(true);
    // No OTHER lever touches it.
    expect(landmarkCivicWithLevers(LEVERS.filter((lever) => lever !== 'landmark-civic'))).toBe(
      true,
    );
    expect(landmarkCivicWithLevers(parseConfig('?levers=-landmark-civic').leversOff)).toBe(false);
    expect(configQuery(parseConfig('?town=civic&levers=-landmark-civic'))).toBe(
      `?levers=${encodeURIComponent('-landmark-civic')}&town=civic`,
    );
  });

  it('rides the street of town halls and schools through #1795’s fixture, which is where it is wired', () => {
    expect(parseConfig('?town=civic').town).toBe('civic');
    const harness = readFileSync(
      fileURLToPath(new URL('../realistic-harness.ts', import.meta.url)),
      'utf8',
    );
    expect(harness).toMatch(/config\.town === 'civic'\s*\?\s*civicStreetFixture\(latitude\)/);
  });

  it('rides the street of churches through #1794’s fixture, which is where it is wired', () => {
    expect(parseConfig('?town=churches').town).toBe('churches');
    const harness = readFileSync(
      fileURLToPath(new URL('../realistic-harness.ts', import.meta.url)),
      'utf8',
    );
    expect(harness).toMatch(/config\.town === 'churches'\s*\?\s*churchStreetFixture\(latitude\)/);
  });

  it('rides the tagged street through #1790’s fixture, which is where it is wired', () => {
    expect(parseConfig('?town=roofs').town).toBe('roofs');
    const harness = readFileSync(
      fileURLToPath(new URL('../realistic-harness.ts', import.meta.url)),
      'utf8',
    );
    expect(harness).toMatch(/config\.town === 'roofs'\s*\?\s*mappedRoofStreetFixture\(latitude\)/);
  });

  it('pitches the split houses, as the product does, unless #1660’s lever takes it out', () => {
    expect(LEVERS).toContain('split-roofs');
    expect(splitRoofsWithLevers([])).toBe(true);
    // No OTHER lever touches it.
    expect(splitRoofsWithLevers(LEVERS.filter((lever) => lever !== 'split-roofs'))).toBe(true);
    expect(splitRoofsWithLevers(parseConfig('?levers=-split-roofs').leversOff)).toBe(false);
    expect(configQuery(parseConfig('?town=mixed&levers=-split-roofs'))).toBe(
      `?levers=${encodeURIComponent('-split-roofs')}&town=mixed`,
    );
  });

  it('builds both surfaces’ shaders, bounded, as the product does, unless a #1523 lever takes one out', () => {
    expect(LEVERS).toContain('ground-blend');
    expect(LEVERS).toContain('road-wear');
    expect(LEVERS).toContain('surface-bounds');
    const drawn = {
      groundBlend: true,
      roadWear: true,
      bounded: true,
      tarmacHue: true,
      variation: true,
      shade: true,
    };
    // No lever is the product, and no OTHER lever touches either surface.
    expect(surfacesWithLevers([])).toEqual(drawn);
    expect(surfacesWithLevers(parseConfig('?levers=-air,-crag,-texture-bias').leversOff)).toEqual(
      drawn,
    );
    // Each lever its own setting, and only that one.
    expect(surfacesWithLevers(parseConfig('?levers=-ground-blend').leversOff)).toEqual({
      ...drawn,
      groundBlend: false,
    });
    expect(surfacesWithLevers(parseConfig('?levers=-road-wear').leversOff)).toEqual({
      ...drawn,
      roadWear: false,
    });
    expect(surfacesWithLevers(parseConfig('?levers=-surface-bounds').leversOff)).toEqual({
      ...drawn,
      bounded: false,
    });
    expect(surfacesWithLevers(parseConfig('?levers=-road-wear,-ground-blend').leversOff)).toEqual({
      ...drawn,
      groundBlend: false,
      roadWear: false,
    });
    // #4639: the road's own hue and the surfaces' variation, each its own lever.
    expect(surfacesWithLevers(parseConfig('?levers=-tarmac-hue').leversOff)).toEqual({
      ...drawn,
      tarmacHue: false,
    });
    expect(surfacesWithLevers(parseConfig('?levers=-surface-variation').leversOff)).toEqual({
      ...drawn,
      variation: false,
    });
    // #4682: and the shade worked out on the device, its own lever.
    expect(LEVERS).toContain('shade');
    expect(surfacesWithLevers(parseConfig('?levers=-shade').leversOff)).toEqual({
      ...drawn,
      shade: false,
    });
    // And the look is neither surface's: its lever leaves both as the product builds them.
    expect(surfacesWithLevers(parseConfig('?levers=-clear-light').leversOff)).toEqual(drawn);
    expect(lookWithLevers([])).toBe(true);
    expect(lookWithLevers(parseConfig('?levers=-tarmac-hue,-surface-variation').leversOff)).toBe(
      true,
    );
    expect(lookWithLevers(parseConfig('?levers=-clear-light').leversOff)).toBe(false);
    // And the URL round-trips, so a tablet row names the program it measured.
    expect(configQuery(parseConfig('?levers=-road-wear,-ground-blend'))).toBe(
      `?levers=${encodeURIComponent('-ground-blend,-road-wear')}`,
    );
    expect(configQuery(parseConfig('?levers=-surface-bounds'))).toBe(
      `?levers=${encodeURIComponent('-surface-bounds')}`,
    );
  });

  it('draws the firs after their depth pre-pass, as the product does, unless its #1523 lever is off', () => {
    expect(LEVERS).toContain('fir-prepass');
    // No lever is the product, and no OTHER lever touches the pre-pass.
    expect(firPrepassWithLevers([])).toBe('drawn');
    expect(
      firPrepassWithLevers(
        parseConfig('?levers=-surface-bounds,-generated-conifers,-foliage-order').leversOff,
      ),
    ).toBe('drawn');
    expect(firPrepassWithLevers(parseConfig('?levers=-fir-prepass').leversOff)).toBe('off');
    // The gate's control is never a URL's to ask for.
    expect(() => parseConfig('?levers=-unprepared')).toThrow(/levers is a comma-separated list/);
    expect(configQuery(parseConfig('?levers=-fir-prepass'))).toBe(
      `?levers=${encodeURIComponent('-fir-prepass')}`,
    );
  });

  it('fades the trees near the camera, as the product does, unless its #545 lever is off', () => {
    expect(LEVERS).toContain('near-tree-fade');
    // No lever is the product, and no OTHER lever touches the fade.
    expect(nearTreeFadeWithLevers([])).toBe('fade');
    expect(
      nearTreeFadeWithLevers(parseConfig('?levers=-fir-prepass,-generated-conifers').leversOff),
    ).toBe('fade');
    expect(nearTreeFadeWithLevers(parseConfig('?levers=-near-tree-fade').leversOff)).toBe('off');
    // The gate's pop control is never a URL's to ask for.
    expect(() => parseConfig('?levers=-cut')).toThrow(/levers is a comma-separated list/);
    expect(configQuery(parseConfig('?levers=-near-tree-fade'))).toBe(
      `?levers=${encodeURIComponent('-near-tree-fade')}`,
    );
  });

  it('loads the roadside models unless they are switched off — #1274', () => {
    // No lever is the product, and another lever leaves them as they are.
    expect(roadsideWithLevers([])).toBe(true);
    expect(roadsideWithLevers(parseConfig('?levers=-air,-crag').leversOff)).toBe(true);
    expect(roadsideWithLevers(parseConfig('?levers=-roadside-models').leversOff)).toBe(false);
    expect(LEVERS).toContain('roadside-models');
    expect(configQuery(parseConfig('?levers=-roadside-models'))).toBe('?levers=-roadside-models');
  });

  it('loads the litter and the chain-link unless each is switched off — #1274, the ruling of 2026-11-05', () => {
    // No lever is the product, and another lever leaves them as they are.
    expect(litterWithLevers([])).toBe(true);
    expect(chainLinkWithLevers([])).toBe(true);
    const roadside = parseConfig('?levers=-roadside-models').leversOff;
    expect(litterWithLevers(roadside)).toBe(true);
    expect(chainLinkWithLevers(roadside)).toBe(true);
    expect(litterWithLevers(parseConfig('?levers=-litter').leversOff)).toBe(false);
    expect(chainLinkWithLevers(parseConfig('?levers=-litter').leversOff)).toBe(true);
    expect(chainLinkWithLevers(parseConfig('?levers=-chain-link').leversOff)).toBe(false);
    expect(LEVERS).toContain('litter');
    expect(LEVERS).toContain('chain-link');
    // The town's pieces go with the lever, and nothing else of it does.
    const town = { overlaps: () => false, chainLinkAt: () => [] };
    expect(townWithChainLink(town, [])).toBe(town);
    const before = townWithChainLink(town, parseConfig('?levers=-chain-link').leversOff);
    expect('chainLinkAt' in before).toBe(false);
    expect(before.overlaps).toBe(town.overlaps);
    // And the grounds town is ridden through #1274's fixture, which is where it is wired.
    expect(parseConfig('?town=grounds').town).toBe('grounds');
    const harness = readFileSync(
      fileURLToPath(new URL('../realistic-harness.ts', import.meta.url)),
      'utf8',
    );
    expect(harness).toMatch(/config\.town === 'grounds'\s*\?\s*fencedGroundsFixture\(latitude\)/);
    // #2362: and the fixture level is ridden as a town, through its own file's corridor.
    expect(parseConfig('?town=level').town).toBe('level');
    expect(harness).toMatch(/config\.town === 'level'\s*\?\s*fixtureLevelTown\(\)/);
    expect(harness).toMatch(/setRealisticLitter\(litterWithLevers\(config\.leversOff\)\)/);
    expect(harness).toMatch(/setRealisticChainLink\(chainLinkWithLevers\(config\.leversOff\)\)/);
    expect(harness).toMatch(/townWithChainLink\(mappedTown\(/);
  });

  it('loads the trees the product loads with no tree lever off, and has no lever for a scanned broadleaf — #1283, #1293', () => {
    // No lever is the product: the page must not draw a set a ride does not.
    expect(treesWithLevers([])).toBe(REALISTIC_TREES_DEFAULT);
    expect(treesWithLevers(parseConfig('?levers=-air,-crag').leversOff)).toBe(
      REALISTIC_TREES_DEFAULT,
    );
    // #1293: #1283's lever went with the scanned broadleaves it loaded. A URL
    // that still names it is REFUSED — never read as the product's trees
    // under the name of a set that no longer exists.
    expect(LEVERS).not.toContain('generated-trees');
    expect(() => parseConfig('?levers=-generated-trees')).toThrow(
      /levers is a comma-separated list/,
    );
    expect(() => parseConfig('?levers=-generated-conifers,-generated-trees')).toThrow(
      /levers is a comma-separated list/,
    );
  });

  it('loads the scanned firs beside the generated broadleaves with the fir’s own lever off — #1294', () => {
    expect(LEVERS).toContain('generated-conifers');
    const firs = treesWithLevers(parseConfig('?levers=-generated-conifers').leversOff);
    expect(firs).toBe('scanned-conifers');
    expect(firs).not.toBe(REALISTIC_TREES_DEFAULT);
    expect(REALISTIC_TREE_SETS).toContain(firs);
    // Another lever beside it changes nothing about the trees.
    expect(treesWithLevers(parseConfig('?levers=-air,-generated-conifers').leversOff)).toBe(
      'scanned-conifers',
    );
    expect(configQuery(parseConfig('?levers=-generated-conifers'))).toBe(
      '?levers=-generated-conifers',
    );
    // Every set the renderer can load has a URL that loads it.
    expect(
      ['', '?levers=-generated-conifers'].map((query) =>
        treesWithLevers(parseConfig(query).leversOff),
      ),
    ).toEqual([...REALISTIC_TREE_SETS]);
  });

  it('takes the rung’s texture bias out when that lever is off, and leaves the rung alone otherwise — #619', () => {
    const rung = { label: 'realistic, reduced', textureLodBias: 1 };
    expect(rungWithLevers(rung, [])).toBe(rung);
    expect(rungWithLevers(rung, ['foliage-order'])).toBe(rung);
    expect(rungWithLevers(rung, ['air'])).toBe(rung);
    expect(rungWithLevers(rung, ['texture-bias'])).toEqual({ ...rung, textureLodBias: 0 });
  });

  it('switches off each layer by name, once, in a fixed order — #616', () => {
    for (const layer of LAYERS) {
      expect(parseConfig(`?layers=-${layer}`).layersOff).toEqual([layer]);
    }
    expect(parseConfig('?layers=-riders,-sky,-riders').layersOff).toEqual(['sky', 'riders']);
    expect(parseConfig('').layersOff).toEqual([]);
  });

  it('refuses a layer it does not know, or one not written as switched off — #616', () => {
    // A typo would otherwise measure every layer ON under the name of one that was off.
    expect(() => parseConfig('?layers=-vegtation')).toThrow(/layers is a comma-separated list/);
    expect(() => parseConfig('?layers=vegetation')).toThrow(/layers is a comma-separated list/);
    expect(() => parseConfig('?layers=')).toThrow(/layers is a comma-separated list/);
    expect(() => parseConfig('?layers=-water,')).toThrow(/layers is a comma-separated list/);
  });

  it('refuses a parameter it does not know, rather than measuring the default under its name', () => {
    expect(() => parseConfig('?wrold=stylised')).toThrow(/unknown parameter "wrold"/);
  });

  it('refuses a value it does not know', () => {
    expect(() => parseConfig('?world=photoreal')).toThrow(/world is one of realistic, stylised/);
    expect(() => parseConfig('?rung=6')).toThrow(/rung is one of 0, 1, 2, 3, 4, 5/);
    // #4933: the sixth rung is the realistic ladder's alone.
    expect(parseConfig('?rung=5').rung).toBe(REALISTIC_LADDER.length - 1);
    expect(() => parseConfig('?world=stylised&rung=5')).toThrow(/rung is one of 0, 1, 2, 3, 4,/);
    expect(() => parseConfig('?ladder=yes')).toThrow(/ladder/);
    expect(() => parseConfig('?seconds=0')).toThrow(/seconds is a number of at least 1/);
    expect(() => parseConfig('?at=-5')).toThrow(/at is a number of at least 0/);
  });

  it('reads a held frame’s clock, and refuses one on a page that is not held — #4388', () => {
    expect(parseConfig('?at=1000').clock).toBeUndefined();
    expect(parseConfig('?at=1000&clock=47.5').clock).toBe(47.5);
    expect(parseConfig('?at=1000&clock=0').clock).toBe(0);
    expect(configQuery(parseConfig('?town=pasture&clock=12&at=1000'))).toBe(
      '?at=1000&clock=12&town=pasture',
    );
    expect(() => parseConfig('?clock=12')).toThrow(/name at/);
    expect(() => parseConfig('?at=1000&clock=-1')).toThrow(/clock is a number of at least 0/);
    expect(() => parseConfig('?at=1000&clock=soon')).toThrow(/clock is a number of at least 0/);
  });

  it('writes back a query that reads as the same configuration', () => {
    for (const search of [
      '',
      '?world=stylised',
      '?rung=1&ladder=0&soak=20',
      '?at=900&panel=0',
      '?layers=-impostors,-vegetation',
      '?rung=1&ladder=0&levers=-foliage-order,-texture-bias',
      '?at=2550&facing=sun&levers=-air',
      '?facing=away',
      '?date=2026-10-31&levers=-decorations',
      '?world=stylised&date=0999-01-06',
      '?date=2026-10-31&decorations=probe&route=village',
    ]) {
      const config = parseConfig(search);
      expect(parseConfig(configQuery(config))).toEqual(config);
    }
  });

  it('writes `date` back as the zero-padded `YYYY-MM-DD` it was read from — #1622', () => {
    expect(configQuery(parseConfig('?date=2026-10-31'))).toBe('?date=2026-10-31');
    expect(configQuery(parseConfig('?date=0999-01-06'))).toBe('?date=0999-01-06');
  });
});

describe('the page’s decoration probe — #1624', () => {
  it('decorates with the product’s table unless the URL asks for the probe, and refuses any other', () => {
    expect(parseConfig('').decorations).toBeUndefined();
    expect(decorationsWithConfig(parseConfig(''))).toBe(HOLIDAY_DECORATIONS);
    const probe = decorationsWithConfig(parseConfig('?decorations=probe'));
    expect(probe).toBe(PROBE_DECORATIONS);
    // Both holidays, every anchor kind, every anchor taken: a probe that
    // placed nothing would let the browser gate's one call pass vacuously.
    for (const holiday of ['halloween', 'winter-lights'] as const) {
      const [kind] = probe[holiday] ?? [];
      expect(kind?.anchors).toEqual(ANCHOR_KINDS);
      expect(kind?.chance).toBe(1);
      expect(kind?.parts).toHaveLength(1);
    }
    expect(() => parseConfig('?decorations=pumpkins')).toThrow(/decorations is one of probe/);
  });
});

describe('the page’s day and its decorations — #1622', () => {
  const NORTH = { hemisphere: 'north', absLatitude: 50 } as const;
  /** "Today" for the page: never Halloween, so a date that is ignored shows. */
  const MID_JULY = () => ({ year: 2026, month: 7, day: 15 });

  it('is this device’s day when the URL names none', () => {
    expect(parseConfig('').date).toBeUndefined();
    expect(DEFAULT_CONFIG.date).toBeUndefined();
    expect(seasonWithLevers(parseConfig(''), NORTH, MID_JULY).holiday).toBeUndefined();
  });

  it('overrides the day in either world', () => {
    for (const world of ['realistic', 'stylised']) {
      const config = parseConfig(`?world=${world}&date=2026-10-31`);
      expect(config.date).toEqual({ year: 2026, month: 10, day: 31 });
      expect(seasonWithLevers(config, NORTH, MID_JULY).holiday).toBe('halloween');
    }
    expect(seasonWithLevers(parseConfig('?date=2027-01-06'), NORTH, MID_JULY).holiday).toBe(
      'winter-lights',
    );
  });

  it('refuses a malformed or impossible day, as it refuses an unknown lever', () => {
    for (const bad of [
      '2026-02-30',
      '2026-13-01',
      '2026-1-5',
      '26-10-31',
      '2026-10-31T00:00',
      '',
      '2026-10-31x',
      'today',
    ]) {
      expect(() => parseConfig(`?date=${encodeURIComponent(bad)}`)).toThrow(
        /date is a real day written YYYY-MM-DD/,
      );
    }
    expect(() => parseConfig('?levers=-decoration')).toThrow(/levers is a comma-separated list/);
  });

  it('drops the holiday on any date with -decorations, and leaves the nature alone', () => {
    expect(LEVERS).toContain('decorations');
    for (const date of ['2026-10-24', '2026-10-31', '2026-11-01', '2026-12-25', '2027-01-06']) {
      const shown = seasonWithLevers(parseConfig(`?date=${date}`), NORTH, MID_JULY);
      const hidden = seasonWithLevers(
        parseConfig(`?date=${date}&levers=-decorations`),
        NORTH,
        MID_JULY,
      );
      expect(shown.holiday).toBeDefined();
      expect(hidden.holiday).toBeUndefined();
      expect(hidden.nature).toEqual(shown.nature);
    }
  });

  it('keeps every leaf up on any date with -nature, and leaves the holiday alone — #4860', () => {
    const season = (levers: string) =>
      seasonWithLevers(parseConfig(`?date=2026-12-20${levers}`), NORTH, MID_JULY);
    expect(season('').nature.winter).toBeGreaterThan(0.5);
    expect(season('&levers=-nature')).toEqual({
      holiday: 'winter-lights',
      nature: { autumn: 0, winter: 0 },
    });
  });
});

describe('nearest-rank percentiles', () => {
  it('reads a sample as a person would', () => {
    const samples = Array.from({ length: 100 }, (_, index) => index + 1);
    expect(percentiles(samples)).toEqual({ p50: 50, p90: 90, p99: 99, count: 100 });
  });

  it('says NaN for nothing timed, never zero', () => {
    expect(Number.isNaN(percentiles([]).p50)).toBe(true);
  });
});

describe('where the page’s roads are ridden, for the route’s own season — #1623', () => {
  it('rides every road where it was when the URL names no place', () => {
    expect(parseConfig('').place).toBeUndefined();
    expect(DEFAULT_CONFIG.place).toBeUndefined();
  });

  it('reads each place, and writes it back as the same configuration', () => {
    for (const place of PLACES) {
      const config = parseConfig(`?place=${place}&date=2026-01-15&town=mixed`);
      expect(config.place).toBe(place);
      expect(parseConfig(configQuery(config))).toEqual(config);
    }
  });

  it('refuses a place it does not know, as it refuses an unknown lever', () => {
    for (const bad of ['north', 'South', '', 'far']) {
      expect(() => parseConfig(`?place=${encodeURIComponent(bad)}`)).toThrow(
        /place is one of south, nordic/,
      );
    }
  });
});

describe('an ordinary ride’s light and weather on the page — #3281', () => {
  it('draws clear daylight when the URL names no look', () => {
    expect(parseConfig('').look).toBeUndefined();
    expect(DEFAULT_CONFIG.look).toBeUndefined();
  });

  it('reads each look, and writes it back as the same configuration', () => {
    for (const look of ['overcast', 'rain', 'dusk', 'rain-dusk'] as const) {
      const config = parseConfig(`?look=${look}&route=village`);
      expect(config.look).toBe(look);
      expect(parseConfig(configQuery(config))).toEqual(config);
    }
  });

  it('refuses a look it does not know', () => {
    for (const bad of ['clear', 'Dusk', 'snow']) {
      expect(() => parseConfig(`?look=${bad}`)).toThrow(/look is one of overcast/);
    }
  });
});

describe('the page’s pixels: an edge smoothing and a render-scale ceiling — #4638', () => {
  const top = REALISTIC_LADDER[0] as QualitySettings;

  it('reads ?smooth= as the smoothing to draw, and refuses any other name', () => {
    expect(DEFAULT_CONFIG.smooth).toBeUndefined();
    expect(parseConfig('?at=700').smooth).toBeUndefined();
    for (const mode of ['none', 'fxaa', 'msaa'] as const) {
      expect(parseConfig(`?smooth=${mode}`).smooth).toBe(mode);
    }
    for (const bad of ['', 'FXAA', 'smaa', 'taa', '4']) {
      expect(() => parseConfig(`?smooth=${bad}`), bad).toThrow(/smooth is one of none/);
    }
  });

  it('reads ?scale= as a ceiling above 0 and at most 1, and refuses anything else', () => {
    expect(DEFAULT_CONFIG.scale).toBeUndefined();
    expect(parseConfig('?scale=0.83').scale).toBe(0.83);
    expect(parseConfig('?scale=1').scale).toBe(1);
    for (const bad of ['', ' ', '0', '-0.5', '1.01', '2', 'half', 'NaN']) {
      expect(() => parseConfig(`?scale=${encodeURIComponent(bad)}`), bad).toThrow(
        /scale is a render-scale ceiling above 0 and at most 1/,
      );
    }
  });

  it('writes both back into the query a run is reported under', () => {
    expect(configQuery(parseConfig('?at=700&smooth=fxaa&scale=0.83'))).toBe(
      '?at=700&smooth=fxaa&scale=0.83',
    );
    expect(configQuery(parseConfig('?at=700'))).toBe('?at=700');
  });

  it('hands the view the rung itself when the URL names neither', () => {
    expect(rungWithPixels(top, { smooth: undefined, scale: undefined })).toBe(top);
    // The rung's own smoothing, named: still the rung.
    expect(rungWithPixels(top, { smooth: 'none', scale: undefined })).toBe(top);
  });

  it('draws the smoothing named in place of the rung’s own, and nothing else of the rung moves', () => {
    expect(top.edgeSmoothing).toBe('none');
    expect(rungWithPixels(top, { smooth: 'fxaa', scale: undefined })).toEqual({
      ...top,
      edgeSmoothing: 'fxaa',
    });
    expect(rungWithPixels(top, { smooth: 'msaa', scale: undefined })).toEqual({
      ...top,
      edgeSmoothing: 'msaa',
    });
  });

  it('caps the render scale as the product caps one: a ceiling, never a floor', () => {
    expect(top.renderScale).toBe(1);
    expect(rungWithPixels(top, { smooth: undefined, scale: 0.83 })).toEqual({
      ...top,
      renderScale: 0.83,
    });
    // A rung already under the ceiling is drawn as the ladder says.
    const floor = QUALITY_LADDER.at(-1) as QualitySettings;
    expect(floor.renderScale).toBeLessThan(0.83);
    expect(rungWithPixels(floor, { smooth: undefined, scale: 0.83 })).toBe(floor);
    expect(rungWithPixels(top, { smooth: 'fxaa', scale: 0.67 })).toEqual({
      ...top,
      renderScale: 0.67,
      edgeSmoothing: 'fxaa',
    });
  });

  it('caps exactly as the product’s own ceiling does, on every rung of both ladders', () => {
    for (const rung of [...REALISTIC_LADDER, ...QUALITY_LADDER]) {
      for (const scale of [undefined, 1, 0.83, 0.67, 0.5, 0.25]) {
        expect(rungWithPixels(rung, { smooth: undefined, scale }), rung.label).toEqual(
          capRenderScale(rung, scale),
        );
      }
    }
  });

  it('draws the apps’ lower rungs at the scales this page’s table names, and not at the apps’ starting ones — #4933', () => {
    const source = readFileSync(fileURLToPath(new URL('./config.ts', import.meta.url)), 'utf8');
    const row = source.split('\n').find((line) => line.startsWith(' * | `scale` |')) ?? '';
    const [rung] = REALISTIC_LADDER.slice(1);
    for (const [smoothing, cap, scale] of [
      ['fxaa', undefined, 0.689],
      ['none', 0.67, 0.556],
    ] as const) {
      const drawn = deviceRung(rung as QualitySettings, smoothing, cap).renderScale;
      expect(drawn).toBeCloseTo(scale, 3);
      expect(row).toContain(`scale=${String(scale)}\``);
      expect(
        rungWithPixels(rung as QualitySettings, { smooth: smoothing, scale }).renderScale,
      ).toBeCloseTo(drawn, 3);
    }
  });

  it('takes the smoothings the ladder names, from a module that imports only types from it', () => {
    expect(SMOOTHINGS).toEqual(EDGE_SMOOTHINGS);
    // The realistic specs load this module in Node, which cannot load the
    // model files `quality.ts` reaches: a value import there is every one of
    // those specs failing to load.
    const source = readFileSync(fileURLToPath(new URL('./config.ts', import.meta.url)), 'utf8');
    const fromQuality = source.match(/import [^;]*from '\.\.\/\.\.\/src\/game\/quality';/g) ?? [];
    expect(fromQuality).toHaveLength(1);
    expect(fromQuality[0]).toMatch(/^import type /);
  });

  it('is what the page hands its view, on every rung the ladder moves to', () => {
    const harness = readFileSync(
      fileURLToPath(new URL('../realistic-harness.ts', import.meta.url)),
      'utf8',
    );
    expect(harness).toContain(
      'rungWithPixels(rungWithLevers(worldRung(at), config.leversOff), config)',
    );
    // The view is made with it and every later rung is set through it.
    expect(harness).toContain('threeGameRenderer.create(canvas, drawnRung(state))');
    // #4643's pair is set from it too, less the town in the distance, and set back.
    expect(harness).toContain('const rung = drawnRung(state);');
    expect(harness.match(/view\.setQuality\(drawnRung\(/g)).toHaveLength(3);
    expect(harness.match(/view\.setQuality\(\{ \.\.\.rung, /g)).toHaveLength(1);
    expect(harness.match(/view\.setQuality\(/g)).toHaveLength(4);
  });
});
