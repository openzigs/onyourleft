// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Mapped footprints for #1540's plans to be asserted over — built from
 * arithmetic, in local metres, beside routes from `route-fixtures-testing.ts`.
 * Nothing here is a real place, and no OpenStreetMap data.
 *
 * ⚠️ **A `-testing.ts` file**, test support to `check-wiring.mjs`: imported by
 * Vitest suites and by nothing that ships.
 */

import type { RouteProfile } from '@onyourleft/domain';
import {
  NO_BUILDING_FIELDS,
  type BuildingFeature,
  type BuildingFields,
  type BuildingType,
  type Landmark,
  type LandUseFeature,
  type PitchSport,
  type PoiClass,
  type StreetFeature,
  type WaterLineFeature,
} from '@onyourleft/map-features';

import {
  EAVES_OVERHANG_METRES,
  FOOTPRINT_ROLES,
  FOOTPRINT_VERTEX_FLOATS,
  type FootprintPlan,
  type FootprintVerdict,
} from './footprint-buildings';
import { archetypeFeaturesOf } from './house-archetypes';
import { ROAD_CLEARANCE_METRES } from './landform';
import { FIXTURE_LATITUDE, headedRoute, northRoute, plannerRoute } from './route-fixtures-testing';
import { corridorOrigin, drawnRoadFrame, type CorridorOrigin } from './terrain';
import type { WorldCorridor } from './world-data/corridor';

/** A point `lateral` metres out from the drawn road at `along`, on its normal's side when positive. */
export function besideRoad(
  profile: RouteProfile,
  origin: CorridorOrigin,
  along: number,
  lateral: number,
): readonly [number, number] {
  const frame = drawnRoadFrame(profile, origin, along);
  if (frame === undefined) throw new Error('the fixture road has no direction there');
  return [frame.x + frame.normalX * lateral, frame.z + frame.normalZ * lateral];
}

/**
 * A ring of `(along, lateral)` pairs beside a straight road, as local metres.
 * Its winding is whatever the pairs give: the plans must not depend on it.
 */
export function ringBeside(
  profile: RouteProfile,
  origin: CorridorOrigin,
  pairs: readonly (readonly [number, number])[],
): Float32Array {
  return Float32Array.from(
    pairs.flatMap(([along, lateral]) => [...besideRoad(profile, origin, along, lateral)]),
  );
}

/** A rectangle `length` along the road by `depth` across it, centred at `(along, lateral)`. */
export function rectangleBeside(
  along: number,
  lateral: number,
  length: number,
  depth: number,
): readonly (readonly [number, number])[] {
  return [
    [along - length / 2, lateral - depth / 2],
    [along + length / 2, lateral - depth / 2],
    [along + length / 2, lateral + depth / 2],
    [along - length / 2, lateral + depth / 2],
  ];
}

/** A regular polygon of `sides` about `(along, lateral)`. */
export function polygonBeside(
  along: number,
  lateral: number,
  radius: number,
  sides: number,
  phase = 0.1,
): readonly (readonly [number, number])[] {
  return Array.from({ length: sides }, (_, index) => {
    const angle = (2 * Math.PI * index) / sides + phase;
    return [along + radius * Math.cos(angle), lateral + radius * Math.sin(angle)] as const;
  });
}

/** A star of `points` vertices about `(along, lateral)`, alternately `outer` and `inner` out. */
export function starBeside(
  along: number,
  lateral: number,
  outer: number,
  inner: number,
  points: number,
): readonly (readonly [number, number])[] {
  return Array.from({ length: points }, (_, index) => {
    const angle = (2 * Math.PI * index) / points;
    const radius = index % 2 === 0 ? outer : inner;
    return [along + radius * Math.cos(angle), lateral + radius * Math.sin(angle)] as const;
  });
}

/** A building's footprint from rings of `(along, lateral)` pairs. */
export function buildingBeside(
  profile: RouteProfile,
  origin: CorridorOrigin,
  rings: readonly (readonly (readonly [number, number])[])[],
  heightMetres: number | null = null,
  part?: { readonly minHeightMetres: number },
): BuildingFeature {
  return {
    kind: part === undefined ? 'building' : 'building_part',
    heightMetres,
    minHeightMetres: part?.minHeightMetres ?? null,
    ...NO_BUILDING_FIELDS,
    rings: rings.map((ring) => ringBeside(profile, origin, ring)),
  };
}

/**
 * `building`, and after it, where it is a part on a `min_height`, what it
 * stands on: a lower part of the same outline (#4861). A part over nothing is
 * brought down to the ground, where it is a building like any other.
 */
export function overItsLowerPart(building: BuildingFeature): BuildingFeature[] {
  const { minHeightMetres } = building;
  if (minHeightMetres === null) return [building];
  return [building, { ...building, heightMetres: minHeightMetres, minHeightMetres: null }];
}

/** A land-use rectangle from `from` to `to` along the road and `near` to `far` across it. */
export function landBeside(
  profile: RouteProfile,
  origin: CorridorOrigin,
  layer: LandUseFeature['layer'],
  kind: string,
  from: number,
  to: number,
  near: number,
  far: number,
): LandUseFeature {
  return {
    layer,
    kind,
    rings: [
      ringBeside(profile, origin, [
        [from, near],
        [to, near],
        [to, far],
        [from, far],
      ]),
    ],
  };
}

/**
 * #1540's verdict fixture's road: 1.5 km level, then a steady 8 % climb to
 * 3 km. Every footprint but the steep one stands on the level.
 */
export function footprintFixtureRoute(): RouteProfile {
  return northRoute(3_000, (along) => (along <= 1_500 ? 10 : 10 + (along - 1_500) * 0.08));
}

/** The named footprints of {@link footprintFixture}, and the verdict each must come to. */
export const FOOTPRINT_FIXTURE_VERDICTS = {
  gable: 'kept',
  ell: 'kept',
  tower: 'kept',
  commercial: 'kept',
  industrial: 'kept',
  courtyard: 'kept',
  ring200: 'kept',
  wide: 'kept',
  part: 'kept',
  underPart: 'kept',
  low: 'kept',
  barn: 'kept',
  farmhouse: 'kept',
  inWood: 'on-excluded-land',
  inPark: 'on-excluded-land',
  inLake: 'on-excluded-land',
  onRoad: 'on-road',
  steep: 'too-steep',
  shed: 'too-small',
  // 22 500 m²: `too-large` until #2662 raised `FOOTPRINT_MAX_AREA` to 100 000.
  warehouse: 'kept',
} as const satisfies Readonly<Record<string, FootprintVerdict>>;

export type FootprintFixtureName = keyof typeof FOOTPRINT_FIXTURE_VERDICTS;

/**
 * #1540's verdict fixture: built-up, farmland, wood, park and water beside
 * {@link footprintFixtureRoute}, every tile covered, and a footprint for each
 * case the rules and the shape rules name — {@link FOOTPRINT_FIXTURE_VERDICTS}.
 */
export function footprintFixture(): {
  readonly profile: RouteProfile;
  readonly origin: CorridorOrigin;
  readonly corridor: WorldCorridor;
  readonly named: Readonly<Record<FootprintFixtureName, BuildingFeature>>;
} {
  const profile = footprintFixtureRoute();
  const origin = corridorOrigin(profile);
  const land = (
    layer: LandUseFeature['layer'],
    kind: string,
    from: number,
    to: number,
    near: number,
    far: number,
  ): LandUseFeature => landBeside(profile, origin, layer, kind, from, to, near, far);
  const building = (
    rings: readonly (readonly (readonly [number, number])[])[],
    height: number | null = null,
    part?: { readonly minHeightMetres: number },
  ): BuildingFeature => buildingBeside(profile, origin, rings, height, part);
  const named: Record<FootprintFixtureName, BuildingFeature> = {
    // Residential, 100–700 m along on the right.
    gable: building([rectangleBeside(330, 40, 14, 10)], 6),
    ell: building([
      [
        [395, 35],
        [409, 35],
        [409, 40],
        [400, 40],
        [400, 45],
        [395, 45],
      ].map(([along, lateral]) => [along as number, lateral as number] as const),
    ]),
    tower: building([rectangleBeside(470, 60, 12, 12)], 30),
    courtyard: building([
      polygonBeside(600, 120, 30, 48),
      polygonBeside(590, 120, 6, 12),
      polygonBeside(612, 118, 5, 10),
    ]),
    wide: building([rectangleBeside(220, 130, 140, 140)], 12),
    part: building([rectangleBeside(520, 120, 12, 12)], 15, { minHeightMetres: 6 }),
    // #4861: what the part stands on.
    underPart: building([rectangleBeside(520, 120, 16, 16)], 6),
    low: building([rectangleBeside(640, 40, 8, 8)], 1.4),
    shed: building([rectangleBeside(380, 120, 3, 3)]),
    // Commercial, 800–1 300 m along on the right.
    commercial: building([rectangleBeside(850, 60, 30, 20)], 9),
    // 200 vertices that each matter: a star, alternately 25 and 22 m out.
    ring200: building([starBeside(950, 150, 25, 22, 200)], 9),
    warehouse: building([rectangleBeside(1_150, 125, 150, 150)], 10),
    // Industrial, 1 050–1 250 m along on the left.
    industrial: building([rectangleBeside(1_150, -100, 60, 40)], 8),
    // Farmland, 1 320–1 480 m along on the right, beside the level road.
    farmhouse: building([rectangleBeside(1_400, 20, 10, 8)]),
    barn: building([
      [
        [1_430, 15],
        [1_442, 15],
        [1_442, 19],
        [1_436, 19],
        [1_436, 25],
        [1_430, 25],
      ].map(([along, lateral]) => [along as number, lateral as number] as const),
    ]),
    // Wood, park and water on the left.
    inWood: building([rectangleBeside(300, -120, 12, 10)]),
    inPark: building([rectangleBeside(520, -120, 12, 10)]),
    inLake: building([rectangleBeside(700, -120, 12, 10)]),
    // Across the carriageway.
    onRoad: building([rectangleBeside(1_050, 3, 8, 8)]),
    // On the 8 % climb, 60 m along it: 4.8 m of the road's own rise under it.
    steep: building([rectangleBeside(2_000, 40, 60, 15)]),
  };
  const corridor: WorldCorridor = {
    routeId: 'footprint-fixture',
    origin,
    covered: () => true,
    coveredBoxes: [{ minX: -1_000, maxX: 1_000, minZ: -500, maxZ: 3_500 }],
    landUse: [
      land('landuse', 'residential', 100, 700, 20, 220),
      land('landuse', 'commercial', 800, 1_300, 20, 220),
      land('landuse', 'industrial', 1_050, 1_250, -220, -20),
      land('landuse', 'farmland', 1_320, 1_480, 12, 220),
      land('landuse', 'farmland', 1_500, 2_500, 20, 220),
      land('landuse', 'wood', 200, 400, -220, -20),
      land('landuse', 'park', 450, 600, -220, -20),
      land('water', 'lake', 650, 750, -220, -20),
    ],
    buildings: Object.values(named),
    paths: [],
    streets: [],
  };
  return { profile, origin, corridor, named };
}

/**
 * #1540's performance fixture: the densest town its budget is stated for —
 * `count` 8 × 8 m houses on a 12 m grid either side of 1.2 km of level road,
 * all on residential land. Planned at ride start in at most 400 ms (#1540).
 */
export function denseTownFixture(count = 2_000): {
  readonly profile: RouteProfile;
  readonly origin: CorridorOrigin;
  readonly corridor: WorldCorridor;
} {
  const profile = northRoute(3_000, () => 10);
  const origin = corridorOrigin(profile);
  const buildings: BuildingFeature[] = [];
  for (const side of [1, -1]) {
    for (let along = 110; along < 1_300 && buildings.length < count; along += 12) {
      for (let lateral = 20; lateral < 215 && buildings.length < count; lateral += 12) {
        buildings.push(
          buildingBeside(profile, origin, [rectangleBeside(along, lateral * side, 8, 8)], 6),
        );
      }
    }
  }
  return {
    profile,
    origin,
    corridor: {
      routeId: 'dense-town',
      origin,
      covered: () => true,
      coveredBoxes: [{ minX: -1_000, maxX: 1_000, minZ: -500, maxZ: 3_500 }],
      landUse: [landBeside(profile, origin, 'landuse', 'residential', 100, 1_300, -220, 220)],
      buildings,
      paths: [],
      streets: [],
    },
  };
}

/**
 * #1549's fixture: a town strung along 3 km of level road — 8 × 8 m houses
 * every 12 m, two rows a side at 25 m and 60 m out, all on residential land.
 * From anywhere along its middle more than `MAPPED_BUILDING_MAX` stand within
 * the belt's reach and some stand past its near level, so the count, the
 * budget and the far level all bind in one fixture.
 *
 * #1856: `nearRow` moves the near rows in. At the 25 m default their
 * doorsteps stand 20.5 m out, past a Delivery parcel's reach, so no house in
 * the town can be a Delivery target; at 12 m they stand 7.5 m out, inside it.
 */
export function rowTownFixture(nearRow = 25): {
  readonly profile: RouteProfile;
  readonly origin: CorridorOrigin;
  readonly corridor: WorldCorridor;
} {
  const profile = northRoute(3_000, () => 10);
  const origin = corridorOrigin(profile);
  const buildings: BuildingFeature[] = [];
  for (let along = 50; along < 2_950; along += 12) {
    for (const lateral of [nearRow, 60, -nearRow, -60]) {
      buildings.push(buildingBeside(profile, origin, [rectangleBeside(along, lateral, 8, 8)], 6));
    }
  }
  return {
    profile,
    origin,
    corridor: {
      routeId: 'row-town',
      origin,
      covered: () => true,
      coveredBoxes: [{ minX: -1_000, maxX: 1_000, minZ: -500, maxZ: 3_500 }],
      landUse: [landBeside(profile, origin, 'landuse', 'residential', 10, 2_990, -100, 100)],
      buildings,
      paths: [],
      streets: [],
    },
  };
}

/**
 * #2655's fixture: a suburb whose houses are mapped and whose land is not.
 * Many US suburbs carry every building footprint in OpenStreetMap and no
 * `landuse=residential` polygon, so the land under them reads `other` and the
 * procedural fields are drawn there. 3 km of level road, fields to
 * {@link UNZONED_SUBURB_FROM} and houses from there to
 * {@link UNZONED_SUBURB_TO}: mapped `building=house`, 8 m along by 18 m
 * deep (a house model's shape, so each is drawn as one), every 20 m along,
 * two rows a side, their middles 21 m and 52 m out — the front row's faces
 * 12 m from the road. From {@link UNZONED_SUBURB_ONE_SIDED} the houses stand
 * on the right only, set back, their middles 36 m and 67 m out, and the left
 * is open ground: the fields across the road stand far enough from every
 * house to be kept, and are the boundaries the houses are ranked against.
 * Covered throughout, and no land use at all. Arithmetic, not a real place.
 */
export function unzonedSuburbFixture(): {
  readonly profile: RouteProfile;
  readonly origin: CorridorOrigin;
  readonly corridor: WorldCorridor;
} {
  const profile = northRoute(3_000, () => 10);
  const origin = corridorOrigin(profile);
  const buildings: BuildingFeature[] = [];
  for (let along = UNZONED_SUBURB_FROM + 10; along < UNZONED_SUBURB_TO; along += 20) {
    const laterals = along < UNZONED_SUBURB_ONE_SIDED ? [21, 52, -21, -52] : [36, 67];
    for (const lateral of laterals) {
      buildings.push({
        ...buildingBeside(profile, origin, [rectangleBeside(along, lateral, 8, 18)], 7),
        buildingType: 'house',
      });
    }
  }
  return {
    profile,
    origin,
    corridor: {
      routeId: 'unzoned-suburb',
      origin,
      covered: () => true,
      coveredBoxes: [{ minX: -1_000, maxX: 1_000, minZ: -500, maxZ: 3_500 }],
      landUse: [],
      buildings,
      paths: [],
      streets: [],
    },
  };
}

/** Where {@link unzonedSuburbFixture}'s houses start along its road, metres: **1 000**. */
export const UNZONED_SUBURB_FROM = 1_000;

/** Where they end: **2 600**. */
export const UNZONED_SUBURB_TO = 2_600;

/** Where they stand on one side of the road only: **1 800**. */
export const UNZONED_SUBURB_ONE_SIDED = 1_800;

/** A mapped street from `(along, lateral)` pairs beside the fixture road, `kind_detail` `detail`. */
export function streetBeside(
  profile: RouteProfile,
  origin: CorridorOrigin,
  pairs: readonly (readonly [number, number])[],
  detail: string,
  grade: StreetFeature['grade'] = 'ground',
): StreetFeature {
  return {
    kind: detail === 'residential' || detail === 'service' ? 'minor_road' : 'other',
    kindDetail: detail,
    grade,
    line: ringBeside(profile, origin, pairs),
  };
}

/**
 * #2684's suburb: a grid of residential streets with **no footprint and no
 * land use** — many US suburbs as OpenStreetMap has them. 3 km of level road;
 * from {@link STREET_SUBURB_FROM} to {@link STREET_SUBURB_TO} the route is
 * itself a mapped `residential` street, with four more parallel to it at
 * 90 m and 180 m either side and cross streets every 120 m out to 240 m: about
 * 160 street metres a hectare, a gridded suburb's. Open ground before and after.
 * `detail` is the streets' `kind_detail`, `grade` their grade: the controls.
 * The streets share a node at every crossing, as OpenStreetMap's do; `joined`
 * false leaves the same lines with none (ADR 0070 D-1.4's control).
 * Covered throughout. Arithmetic, not a real place.
 */
export function streetSuburbFixture(
  detail = 'residential',
  grade: StreetFeature['grade'] = 'ground',
  landUse: (profile: RouteProfile, origin: CorridorOrigin) => readonly LandUseFeature[] = () => [],
  joined = true,
): {
  readonly profile: RouteProfile;
  readonly origin: CorridorOrigin;
  readonly corridor: WorldCorridor;
} {
  const profile = northRoute(3_000, () => 10);
  const origin = corridorOrigin(profile);
  const streets: StreetFeature[] = [];
  // As OpenStreetMap has a junction: a node both streets hold, so a join is a
  // vertex they share (`land-class.ts` §`INFERRED_JOIN_SNAP_METRES`).
  // `joined` false: the same lines with no node in common, so no join to count.
  const crossings: number[] = [];
  for (let along = STREET_SUBURB_FROM; along <= STREET_SUBURB_TO; along += 120)
    crossings.push(along);
  const stations = joined ? crossings : [];
  const laterals = [-180, -90, 0, 90, 180];
  for (const lateral of laterals) {
    streets.push(
      streetBeside(
        profile,
        origin,
        [
          [STREET_SUBURB_FROM, lateral],
          ...stations.map((along) => [along, lateral] as const),
          [STREET_SUBURB_TO, lateral],
        ],
        detail,
        grade,
      ),
    );
  }
  for (const along of crossings) {
    streets.push(
      streetBeside(
        profile,
        origin,
        [
          [along, -240],
          ...(joined ? laterals.map((lateral) => [along, lateral] as const) : []),
          [along, 240],
        ],
        detail,
        grade,
      ),
    );
  }
  return {
    profile,
    origin,
    corridor: {
      routeId: 'street-suburb',
      origin,
      covered: () => true,
      coveredBoxes: [{ minX: -1_000, maxX: 1_000, minZ: -500, maxZ: 3_500 }],
      landUse: landUse(profile, origin),
      buildings: [],
      paths: [],
      streets,
    },
  };
}

/** Where {@link streetSuburbFixture}'s streets start along its road, metres: **1 000**. */
export const STREET_SUBURB_FROM = 1_000;

/** Where they end: **2 440**. */
export const STREET_SUBURB_TO = 2_440;

/**
 * #2684's rural control: a farm road with a house every few hundred metres
 * and no footprint mapped. The route is a mapped `residential` road its whole
 * 3 km — as the US road import tagged many a farm road — with one crossroads
 * at 1 500 m and a 120 m `service` driveway every 300 m, alternately left and
 * right: about 34 street metres a hectare at the crossroads, and less
 * everywhere else (`land-class.ts` §`INFERRED_DENSITY_WINDOW_CELLS`' window). No land use. Arithmetic, not a real place.
 */
export function farmRoadFixture(): {
  readonly profile: RouteProfile;
  readonly origin: CorridorOrigin;
  readonly corridor: WorldCorridor;
} {
  const profile = northRoute(3_000, () => 10);
  const origin = corridorOrigin(profile);
  const streets: StreetFeature[] = [
    streetBeside(
      profile,
      origin,
      [
        [5, 0],
        [2_995, 0],
      ],
      'residential',
    ),
    streetBeside(
      profile,
      origin,
      [
        [1_500, -250],
        [1_500, 250],
      ],
      'residential',
    ),
  ];
  for (let along = 150; along < 3_000; along += 300) {
    const side = Math.round(along / 300) % 2 === 0 ? 1 : -1;
    streets.push(
      streetBeside(
        profile,
        origin,
        [
          [along, 0],
          [along, 120 * side],
        ],
        'service',
      ),
    );
  }
  return {
    profile,
    origin,
    corridor: {
      routeId: 'farm-road',
      origin,
      covered: () => true,
      coveredBoxes: [{ minX: -1_000, maxX: 1_000, minZ: -500, maxZ: 3_500 }],
      landUse: [],
      buildings: [],
      paths: [],
      streets,
    },
  };
}

/**
 * The structure rung #1586's frame of {@link mixedTownFixture} is refilled at,
 * the rider at 1 750 m: **12** — #3132, and since #3161 the browser gate's too.
 * The frame's procedural lots stood on the mapped buildings' plots and filled
 * the realistic rung's 36 (`realistic-budget.ts` §`REALISTIC_STRUCTURE_ITEMS`)
 * until #3132 kept every procedural building off a mapped building's plot:
 * measured since, the frame carries 15 structures, 6 buildings and 9 hedges,
 * and no billboard. A rung of 12 is one they fill, so the frame is still the
 * one #1586 is about — the structures beyond the town's end fill every slot,
 * and the town's nearest buildings are drawn because they are nearer.
 * `mapped-building-belt.test.ts` §"#1586" and `game-harness.ts`
 * §`townEdgeProbe` both refill at it.
 */
export const MIXED_TOWN_EDGE_RUNG = 12;

/**
 * #1581's fixture: a town of mixed footprints, as a real map has them, where
 * #1549's are identical boxes in rows. Along 1 km of level road from 1 000 m,
 * both sides: houses every 20 m in two rows, each a rectangle 6 to 14 m along
 * by 6 to 12 m deep, turned up to 15° off the road, 3.5 to 12 m high or with
 * no height mapped; every fifth an L. Residential land to 1 600 m and
 * commercial beyond, so a high street of flat roofs follows the houses. Every
 * number is drawn from a fixed sequence, so the town is the same every run.
 */
export function mixedTownFixture(latitude = FIXTURE_LATITUDE): {
  readonly profile: RouteProfile;
  readonly origin: CorridorOrigin;
  readonly corridor: WorldCorridor;
} {
  const profile = northRoute(3_000, () => 10, { latitude });
  const origin = corridorOrigin(profile);
  let state = 0x15_81;
  const next = (): number => {
    // A 32-bit xorshift: a fixed sequence, not a seed the ride reads.
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 0x1_0000_0000;
  };
  const heights = [null, 3.5, 5, 6, 7, 8.5, 9, 12] as const;
  const buildings: BuildingFeature[] = [];
  for (let along = 1_000; along < 2_000; along += 20) {
    for (const [lateral, row] of [
      [22, 0],
      [-22, 0],
      [48, 1],
      [-48, 1],
    ] as const) {
      const length = 6 + next() * 8;
      const depth = 6 + next() * 6;
      const turn = ((next() * 2 - 1) * 15 * Math.PI) / 180;
      const height = heights[Math.floor(next() * heights.length)] ?? null;
      const ell = (buildings.length + row) % 5 === 0;
      const centreAlong = along + (next() - 0.5) * 4;
      const centreLateral = lateral + (next() - 0.5) * 4;
      const a = length / 2;
      const d = depth / 2;
      const corners: readonly (readonly [number, number])[] = ell
        ? [
            [-a, -d],
            [a, -d],
            [a, 0],
            [0, 0],
            [0, d],
            [-a, d],
          ]
        : [
            [-a, -d],
            [a, -d],
            [a, d],
            [-a, d],
          ];
      const ring = corners.map(
        ([x, y]) =>
          [
            centreAlong + x * Math.cos(turn) - y * Math.sin(turn),
            centreLateral + x * Math.sin(turn) + y * Math.cos(turn),
          ] as const,
      );
      buildings.push(buildingBeside(profile, origin, [ring], height));
    }
  }
  return {
    profile,
    origin,
    corridor: {
      routeId: 'mixed-town',
      origin,
      covered: () => true,
      coveredBoxes: [{ minX: -1_000, maxX: 1_000, minZ: -500, maxZ: 3_500 }],
      landUse: [
        landBeside(profile, origin, 'landuse', 'residential', 950, 1_600, -70, 70),
        landBeside(profile, origin, 'landuse', 'commercial', 1_600, 2_050, -70, 70),
      ],
      buildings,
      paths: [],
      streets: [],
    },
  };
}

/**
 * #1585's fixture: a Richmond street, the kind of footprint the RVA set was
 * modelled from — along 400 m of level road from 1 000 m, both sides, a lot
 * every 10 m: a house 7 m along the road by 19 m deep, its narrow end to the
 * road, on residential land; and beyond 1 200 m on commercial land a shop
 * 7.5 m by 24 m. Every third lot is instead a square 11 m house or shop,
 * which no model fits, so models and extrusions stand side by side. Every
 * footprint is a rectangle square to the road, with no height mapped, so
 * each is two storeys (#1540's default).
 */
export function richmondStreetFixture(latitude = FIXTURE_LATITUDE): {
  readonly profile: RouteProfile;
  readonly origin: CorridorOrigin;
  readonly corridor: WorldCorridor;
} {
  const profile = northRoute(3_000, () => 10, { latitude });
  const origin = corridorOrigin(profile);
  const buildings: BuildingFeature[] = [];
  for (let along = 1_000, lot = 0; along < 1_400; along += 10, lot += 1) {
    const shop = along >= 1_200;
    const square = lot % 3 === 2;
    const wide = square ? 11 : shop ? 7.5 : 7;
    const deep = square ? 11 : shop ? 24 : 19;
    for (const side of [1, -1]) {
      buildings.push(
        buildingBeside(profile, origin, [
          rectangleBeside(along, side * (12 + deep / 2), wide, deep),
        ]),
      );
    }
  }
  return {
    profile,
    origin,
    corridor: {
      routeId: 'richmond-street',
      origin,
      covered: () => true,
      coveredBoxes: [{ minX: -1_000, maxX: 1_000, minZ: -500, maxZ: 3_500 }],
      landUse: [
        landBeside(profile, origin, 'landuse', 'residential', 950, 1_195, -70, 70),
        landBeside(profile, origin, 'landuse', 'commercial', 1_195, 1_450, -70, 70),
      ],
      buildings,
      paths: [],
      streets: [],
    },
  };
}

/** A ring as `(x, y)` corners in metres, from its own origin: `x` along the road and `y` out from it. */
export type ShapeCorners = readonly (readonly [number, number])[];

/**
 * #1660's shapes, each a ring of corners from its own origin: an L (14 × 10 m
 * with a 6 × 5 m notch), a T, a U, a Z (two rectangles stepped), a box at
 * 0.9 rectangularity (14 × 10 m less a 3.5 × 4 m corner), a 12-gon, and a
 * quadrilateral with one edge 20° off the others' axis.
 */
export const ROOF_SHAPES = {
  ell: [
    [0, 0],
    [14, 0],
    [14, 5],
    [8, 5],
    [8, 10],
    [0, 10],
  ],
  tee: [
    [4.5, 0],
    [9.5, 0],
    [9.5, 6],
    [14, 6],
    [14, 10],
    [0, 10],
    [0, 6],
    [4.5, 6],
  ],
  you: [
    [0, 0],
    [14, 0],
    [14, 10],
    [10, 10],
    [10, 5],
    [4, 5],
    [4, 10],
    [0, 10],
  ],
  zed: [
    [0, 0],
    [8, 0],
    [8, 4],
    [14, 4],
    [14, 9],
    [6, 9],
    [6, 5],
    [0, 5],
  ],
  notched: [
    [0, 0],
    [14, 0],
    [14, 6],
    [10.5, 6],
    [10.5, 10],
    [0, 10],
  ],
  dodecagon: Array.from({ length: 12 }, (_, index) => {
    const angle = (2 * Math.PI * index) / 12 + 0.1;
    return [6 + 6 * Math.cos(angle), 6 + 6 * Math.sin(angle)] as const;
  }),
  skewed: [
    [0, 0],
    [14, 0],
    [14 + 10 * Math.tan((20 * Math.PI) / 180), 10],
    [0, 10],
  ],
} as const satisfies Readonly<Record<string, ShapeCorners>>;

/** One of {@link ROOF_SHAPES}. */
export type RoofShapeName = keyof typeof ROOF_SHAPES;

/** A shape's corners as `(along, lateral)` pairs, its origin at `(along, lateral)`. */
export function shapeBeside(
  corners: ShapeCorners,
  along: number,
  lateral: number,
): readonly (readonly [number, number])[] {
  return corners.map(([x, y]) => [along + x, lateral + y] as const);
}

/**
 * #1660's cap fixture: a U whose two arms are 120 m long and 1.6 m wide, a
 * 1 m base across their ends, and a one-sided saw-tooth of 0.7 m every 5.1 m
 * along all four of the arms' long walls — each tooth within the snap of the
 * axis, and too deep for #1540's 0.5 m simplification to remove, so its
 * walls alone are past `FOOTPRINT_MAX_FAR_TRIANGLES` once more vertices than
 * `FOOTPRINT_MAX_VERTICES` are kept.
 */
export function sawToothYou(): ShapeCorners {
  const teeth = 0.7;
  const length = 120;
  const arm = 1.6;
  const gap = 2;
  const step = 5.1;
  // A long wall from `from` to `to` along x at `y`, its teeth pointing `into` the arm.
  const wall = (from: number, to: number, y: number, into: number): [number, number][] => {
    const out: [number, number][] = [];
    const count = Math.round(Math.abs(to - from) / step);
    for (let k = 0; k <= count; k += 1) {
      const x = from + ((to - from) * k) / count;
      out.push([x, k % 2 === 1 && k < count ? y + into * teeth : y]);
    }
    return out;
  };
  return [
    // The first arm's outer wall, out along y = 0; its end; its inner wall back.
    ...wall(0, length, 0, 1),
    ...wall(length, 1, arm, -1),
    // The base, then the second arm's inner wall out and its outer wall back.
    ...wall(1, length, arm + gap, 1),
    ...wall(length, 0, 2 * arm + gap, -1),
  ];
}

/**
 * #1635's fixture: a terraced street, for the owner's by-eye pair on the
 * realistic page (`?town=terrace`). Along 400 m of level road from 1 000 m,
 * both sides, rows of houses that share their side walls: each 6 to 9 m along
 * the road by 12 m deep, its front 14 m out, of a height drawn from a short
 * list so that neighbours are now the same height and now not, and a 6 m
 * alley after every eighth. Residential land to 1 200 m and commercial
 * beyond, as `mixedTownFixture` lays its land, so the press classes the
 * street a town. Every number is drawn from a fixed sequence.
 */
export function terraceStreetFixture(latitude = FIXTURE_LATITUDE): {
  readonly profile: RouteProfile;
  readonly origin: CorridorOrigin;
  readonly corridor: WorldCorridor;
} {
  const profile = northRoute(3_000, () => 10, { latitude });
  const origin = corridorOrigin(profile);
  let state = 0x16_35;
  const next = (): number => {
    // A 32-bit xorshift: a fixed sequence, not a seed the ride reads.
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 0x1_0000_0000;
  };
  const heights = [9, 9, 9, 12, 6, 15] as const;
  const buildings: BuildingFeature[] = [];
  for (const side of [1, -1]) {
    let along = 1_000;
    let inRow = 0;
    while (along < 1_400) {
      const width = 6 + Math.floor(next() * 4);
      const height = heights[Math.floor(next() * heights.length)] ?? 9;
      buildings.push(
        buildingBeside(
          profile,
          origin,
          [rectangleBeside(along + width / 2, side * 20, width, 12)],
          height,
        ),
      );
      along += width;
      inRow += 1;
      if (inRow === 8) {
        along += 6;
        inRow = 0;
      }
    }
  }
  return {
    profile,
    origin,
    corridor: {
      routeId: 'terrace-street',
      origin,
      covered: () => true,
      coveredBoxes: [{ minX: -1_000, maxX: 1_000, minZ: -500, maxZ: 3_500 }],
      landUse: [
        landBeside(profile, origin, 'landuse', 'residential', 950, 1_200, -70, 70),
        landBeside(profile, origin, 'landuse', 'commercial', 1_200, 1_450, -70, 70),
      ],
      buildings,
      paths: [],
      streets: [],
    },
  };
}

/**
 * #1637's fixture: a city centre along 1 km of level road from 1 000 m, both
 * sides — commercial land 260 m either side, and blocks 20 × 20 m every 25 m
 * along and across, 15 m (five storeys) high, from 32 m out to 252 m, so
 * #1633 reads it as `city-centre` (about 57 % coverage, a median of five
 * storeys) and the first 32 m beside the road is built-up land with no
 * footprint: the frontage #1637's terraced blocks fill. A park 40 m along by
 * 56 m deep beside the road on the right from 1 400 m, which no block may
 * stand on. No street is mapped. `use` is the land's: `residential` is the
 * same blocks on land the map calls houses.
 */
export function cityStreetscapeFixture(
  latitude = FIXTURE_LATITUDE,
  use: 'commercial' | 'residential' = 'commercial',
): {
  readonly profile: RouteProfile;
  readonly origin: CorridorOrigin;
  readonly corridor: WorldCorridor;
} {
  const profile = northRoute(3_000, () => 10, { latitude });
  const origin = corridorOrigin(profile);
  const buildings: BuildingFeature[] = [];
  for (let along = 1_012.5; along < 2_000; along += 25) {
    for (let lateral = 42; lateral < 252; lateral += 25) {
      for (const side of [1, -1]) {
        buildings.push(
          buildingBeside(profile, origin, [rectangleBeside(along, side * lateral, 20, 20)], 15),
        );
      }
    }
  }
  return {
    profile,
    origin,
    corridor: {
      routeId: 'city-centre',
      origin,
      covered: () => true,
      coveredBoxes: [{ minX: -1_000, maxX: 1_000, minZ: -500, maxZ: 3_500 }],
      landUse: [
        landBeside(profile, origin, 'landuse', use, 1_000, 2_000, -260, 260),
        landBeside(profile, origin, 'landuse', 'park', 1_400, 1_440, 4, 60),
      ],
      buildings,
      paths: [],
      streets: [],
    },
  };
}

/**
 * #1542's countryside, for the owner's by-eye pair on the realistic page
 * (`?town=countryside`): from 900 m to 2 100 m of a level road, fields either
 * side with a gap between two of them, a field set back behind open ground, a
 * wood on each side and a park — every class #1542 plants and bounds by. No
 * building. Every tile covered.
 */
export function countrysideFixture(latitude = FIXTURE_LATITUDE): {
  readonly profile: RouteProfile;
  readonly origin: CorridorOrigin;
  readonly corridor: WorldCorridor;
} {
  const profile = northRoute(3_000, () => 10, { latitude });
  const origin = corridorOrigin(profile);
  const land = (kind: string, from: number, to: number, near: number, far: number) =>
    landBeside(profile, origin, 'landuse', kind, from, to, near, far);
  return {
    profile,
    origin,
    corridor: {
      routeId: 'countryside',
      origin,
      covered: () => true,
      coveredBoxes: [{ minX: -1_000, maxX: 1_000, minZ: -500, maxZ: 3_500 }],
      landUse: [
        // Positive lateral: two fields with a gap, a wood, a field set back.
        land('farmland', 900, 1_180, 4, 300),
        land('farmland', 1_230, 1_450, 4, 300),
        land('wood', 1_450, 1_700, 4, 300),
        land('farmland', 1_700, 2_100, 40, 300),
        // Negative: a field, a wood 30 m back behind a strip of field, a park.
        land('farmland', 900, 1_350, -300, -4),
        land('wood', 1_350, 1_650, -300, -30),
        land('farmland', 1_350, 1_650, -30, -4),
        land('park', 1_650, 1_850, -300, -4),
        land('farmland', 1_850, 2_100, -300, -4),
      ],
      buildings: [],
      paths: [],
      streets: [],
    },
  };
}

/**
 * #1274's fixture: the grounds a chain-link fence stands beside, along 3 km
 * of level road, and a field that keeps its own fence.
 *
 * - **Right, 950–1 250 m**: an industrial estate mapped to 2 m from the
 *   road's line, as OpenStreetMap often draws one, with two sheds well back.
 *   Its frontage is fenced on the field verge's line (`chain-link.ts`).
 * - **Left, 1 300–1 550 m**: a school from 6 m back, its building 135 m in,
 *   and a pitch inside it from 1 380 m to 1 480 m.
 * - **Right, 1 600–1 750 m**: a pitch of its own, from 10 m back.
 * - **Left, 1 600–2 100 m**: farmland from the verge, and a wood beside it
 *   from 1 800 m — the field fence between them keeps its planks.
 */
export function fencedGroundsFixture(latitude = FIXTURE_LATITUDE): {
  readonly profile: RouteProfile;
  readonly origin: CorridorOrigin;
  readonly corridor: WorldCorridor;
} {
  const profile = northRoute(3_000, () => 10, { latitude });
  const origin = corridorOrigin(profile);
  const land = (kind: string, from: number, to: number, near: number, far: number) =>
    landBeside(profile, origin, 'landuse', kind, from, to, near, far);
  const shed = (along: number, lateral: number, length: number, depth: number) =>
    buildingBeside(
      profile,
      origin,
      [
        [
          [along - length / 2, lateral - depth / 2],
          [along + length / 2, lateral - depth / 2],
          [along + length / 2, lateral + depth / 2],
          [along - length / 2, lateral + depth / 2],
        ],
      ],
      8,
    );
  return {
    profile,
    origin,
    corridor: {
      routeId: 'fenced-grounds',
      origin,
      covered: () => true,
      coveredBoxes: [{ minX: -1_000, maxX: 1_000, minZ: -500, maxZ: 3_500 }],
      landUse: [
        land('industrial', 950, 1_250, 2, 160),
        land('school', 1_300, 1_550, -6, -160),
        land('pitch', 1_380, 1_480, -40, -110),
        land('pitch', 1_600, 1_750, 10, 90),
        land('farmland', 1_600, 2_100, -4, -300),
        land('wood', 1_800, 2_100, -60, -300),
      ],
      buildings: [shed(1_050, 70, 50, 30), shed(1_170, 90, 40, 40), shed(1_420, -135, 50, 20)],
      paths: [],
      streets: [],
    },
  };
}

/**
 * #2685's fixture: a golf course and a cemetery beside 3 km of level road,
 * for the owner's by-eye pair (`?town=parks`, whose before is
 * `levers=-park-dressing`). **Rectangles from arithmetic, no real place.**
 *
 * - **Right, 900–1 600 m**: a golf course from 8 m back to 420 m, with two
 *   mapped sand bunkers in it, at 1 180 m and 1 420 m.
 * - **Left, 1 000–1 300 m**: a cemetery from 10 m back to 190 m.
 * - **Left, 1 350–1 600 m**: a plain park, the control: mown, as before.
 * - **Right, 1 700–2 100 m**: a second cemetery, from 30 m back, behind a field.
 */
export function parksFixture(latitude = FIXTURE_LATITUDE): {
  readonly profile: RouteProfile;
  readonly origin: CorridorOrigin;
  readonly corridor: WorldCorridor;
} {
  const profile = northRoute(3_000, () => 10, { latitude });
  const origin = corridorOrigin(profile);
  const land = (kind: string, from: number, to: number, near: number, far: number) =>
    landBeside(profile, origin, 'landuse', kind, from, to, near, far);
  return {
    profile,
    origin,
    corridor: {
      routeId: 'parks',
      origin,
      covered: () => true,
      coveredBoxes: [{ minX: -1_000, maxX: 1_000, minZ: -500, maxZ: 3_500 }],
      landUse: [
        land('golf_course', 900, 1_600, 8, 420),
        land('sand', 1_170, 1_192, 60, 78),
        land('sand', 1_410, 1_426, 140, 162),
        land('cemetery', 1_000, 1_300, -190, -10),
        land('park', 1_350, 1_600, -300, -10),
        land('farmland', 1_700, 2_100, 4, 30),
        land('cemetery', 1_700, 2_100, 30, 200),
      ],
      buildings: [],
      paths: [],
      streets: [],
    },
  };
}

/**
 * #2974's owner's page, `town=water`: a level road with the map's water
 * beside it, from arithmetic and no real place — on the right a stream 20 m
 * out from 900 to 1 500 m and a river 40 m out from 1 600 to 2 100 m; on the
 * left a ditch 6 m out, beside the verge, from 900 to 2 100 m, and a drain
 * crossing the road at 1 300 m, which is not bridged; and from 1 150 to
 * 1 450 m, on residential land 15 to 70 m out on the left, three back-garden
 * swimming pools, a round one and a fountain.
 */
export function waterFixture(latitude = FIXTURE_LATITUDE): {
  readonly profile: RouteProfile;
  readonly origin: CorridorOrigin;
  readonly corridor: WorldCorridor;
} {
  const profile = northRoute(3_000, () => 10, { latitude });
  const origin = corridorOrigin(profile);
  const line = (
    kind: WaterLineFeature['kind'],
    pairs: readonly (readonly [number, number])[],
  ): WaterLineFeature => ({ kind, line: ringBeside(profile, origin, pairs) });
  const pool = (kind: string, ring: readonly (readonly [number, number])[]): LandUseFeature => ({
    layer: 'water',
    kind,
    rings: [ringBeside(profile, origin, ring)],
  });
  return {
    profile,
    origin,
    corridor: {
      routeId: 'water',
      origin,
      covered: () => true,
      coveredBoxes: [{ minX: -1_000, maxX: 1_000, minZ: -500, maxZ: 3_500 }],
      landUse: [
        landBeside(profile, origin, 'landuse', 'residential', 1_150, 1_450, -15, -70),
        pool('swimming_pool', rectangleBeside(1_180, -30, 10, 5)),
        pool('swimming_pool', rectangleBeside(1_230, -45, 12, 6)),
        pool('swimming_pool', rectangleBeside(1_290, -28, 8, 4)),
        pool('swimming_pool', polygonBeside(1_350, -40, 3, 12)),
        pool('fountain', polygonBeside(1_410, -22, 2, 10)),
      ],
      buildings: [],
      paths: [],
      streets: [],
      waterLines: [
        line('stream', [
          [900, 20],
          [1_200, 22],
          [1_500, 20],
        ]),
        line('river', [
          [1_600, 40],
          [2_100, 40],
        ]),
        line('ditch', [
          [900, -6],
          [2_100, -6],
        ]),
        line('drain', [
          [1_300, -150],
          [1_300, 150],
        ]),
      ],
    },
  };
}

/** Where {@link footwaysFixture}'s zebra crossing crosses the road, metres along it. */
export const FOOTWAYS_FIXTURE_CROSSING = 1_200;

/**
 * #2972's footways: 3 km of level road. From 950 m to 1 550 m a suburb —
 * residential land, houses 22 m out both sides, a sidewalk 6 m out on each
 * side and a cycleway 9.5 m out on the left — with a zebra crossing the road
 * at {@link FOOTWAYS_FIXTURE_CROSSING} and a footway's crossing of a side
 * street nowhere near the route (no zebra). From 1 650 m to 2 150 m a park on
 * the left with a park path along it, a footway across it and a flight of
 * steps up from the road. Covered throughout; arithmetic, not a real place.
 */
export function footwaysFixture(latitude = FIXTURE_LATITUDE): {
  readonly profile: RouteProfile;
  readonly origin: CorridorOrigin;
  readonly corridor: WorldCorridor;
} {
  const profile = northRoute(3_000, () => 10, { latitude });
  const origin = corridorOrigin(profile);
  const house: StreetHouse = { corners: rectangleBeside(0, 0, 12, 8.5), height: 6.5 };
  const buildings: BuildingFeature[] = [];
  for (let along = 1_000; along < 1_500; along += 25) {
    for (const side of [1, -1]) {
      const ring = house.corners.map(([a, n]) => [along + a, side * 22 + n] as const);
      buildings.push(buildingBeside(profile, origin, [ring], house.height));
    }
  }
  const along = (from: number, to: number, lateral: number): (readonly [number, number])[] => {
    const pairs: (readonly [number, number])[] = [];
    for (let at = from; at <= to; at += 10) pairs.push([at, lateral]);
    return pairs;
  };
  const path = (kindDetail: string, pairs: readonly (readonly [number, number])[]) => ({
    kind: 'path',
    kindDetail,
    line: ringBeside(profile, origin, pairs),
  });
  return {
    profile,
    origin,
    corridor: {
      routeId: 'footways',
      origin,
      covered: () => true,
      coveredBoxes: [{ minX: -1_000, maxX: 1_000, minZ: -500, maxZ: 3_500 }],
      landUse: [
        landBeside(profile, origin, 'landuse', 'residential', 950, 1_550, -70, 70),
        landBeside(profile, origin, 'landuse', 'park', 1_650, 2_150, -200, -8),
      ],
      buildings,
      paths: [
        path('sidewalk', along(950, 1_550, 6)),
        path('sidewalk', along(950, 1_550, -6)),
        path('cycleway', along(950, 1_550, -9.5)),
        path('crossing', [
          [FOOTWAYS_FIXTURE_CROSSING, -6],
          [FOOTWAYS_FIXTURE_CROSSING, 6],
        ]),
        // A crossing of a side street 60 m off the route, parallel to it: no zebra.
        path('crossing', [
          [1_300, 60],
          [1_310, 60],
        ]),
        path('', along(1_650, 2_150, -40)),
        path('footway', [
          [1_700, -12],
          [1_800, -70],
          [1_900, -120],
        ]),
        path('steps', [
          [2_000, -10],
          [2_000, -18],
        ]),
      ],
      streets: [],
    },
  };
}

/**
 * #2973's neighbourhood: a grid of streets the route runs through, for the
 * nearby streets' by-eye pair (`town=streets`, before `levers=-nearby-streets`).
 * 3 km of level road; from {@link NEIGHBOURHOOD_FROM} to
 * {@link NEIGHBOURHOOD_TO}, on residential land:
 *
 * - **Parallel streets** 50, 100 and 150 m out each side, residential, which
 *   never touch the route;
 * - **cross streets** every 150 m, 170 m each side, which do: a junction's
 *   stub, then the street running on from it;
 * - **houses** of 9 m square, 13 m back from either side of each parallel
 *   street, every 20 m, with every third one's driveway mapped (a `service`
 *   road from the street to its door);
 * - **a parking aisle** on the right at 1 400 m, and one footprint the map
 *   draws across a parallel street at 1 620 m — which the road wins
 *   (`on-street`).
 *
 * Since #4749 `road.heading` turns the road, degrees east of north, and the
 * town with it, and `road.length` is how long the road is, metres: no shorter
 * than 2 200, the town's land ending at 2 150. Asked for neither, it is the
 * town it was: due north and {@link NEIGHBOURHOOD_ROAD_METRES} long. A road
 * due north is the cheapest there is for anything that keeps a box square to
 * the axes (#4709), so a cost measured here is measured on another too
 * (`tools/scene-profile`).
 *
 * Arithmetic, not a real place.
 */
export function neighbourhoodFixture(
  latitude = FIXTURE_LATITUDE,
  road: { readonly heading?: number; readonly length?: number } = {},
): {
  readonly profile: RouteProfile;
  readonly origin: CorridorOrigin;
  readonly corridor: WorldCorridor;
} {
  const heading = road.heading ?? 0;
  const length = road.length ?? NEIGHBOURHOOD_ROAD_METRES;
  const profile = headedRoute(length, () => 10, heading, { latitude });
  const origin = corridorOrigin(profile);
  const streets: StreetFeature[] = [];
  const buildings: BuildingFeature[] = [];
  const laterals = [50, 100, 150];
  for (const side of [1, -1]) {
    for (const lateral of laterals) {
      streets.push(
        streetBeside(
          profile,
          origin,
          [
            [NEIGHBOURHOOD_FROM, lateral * side],
            [NEIGHBOURHOOD_TO, lateral * side],
          ],
          'residential',
        ),
      );
      for (let along = NEIGHBOURHOOD_FROM + 15; along < NEIGHBOURHOOD_TO - 10; along += 20) {
        // Clear of the cross streets' corners.
        const block = (along - NEIGHBOURHOOD_FROM) % 150;
        if (block < 12 || block > 138) continue;
        for (const facing of [1, -1]) {
          const out = (lateral + facing * 13) * side;
          // Not on the road's own verge, nor in the next street's houses.
          if (Math.abs(out) < 30 || Math.abs(out) > 165) continue;
          buildings.push(buildingBeside(profile, origin, [rectangleBeside(along, out, 9, 9)], 7));
          if (Math.round(along / 20) % 3 === 0) {
            streets.push(
              streetBeside(
                profile,
                origin,
                [
                  [along, lateral * side],
                  [along, (lateral + facing * 8.5) * side],
                ],
                'service',
              ),
            );
          }
        }
      }
    }
  }
  for (let along = NEIGHBOURHOOD_FROM; along <= NEIGHBOURHOOD_TO; along += 150) {
    streets.push(
      streetBeside(
        profile,
        origin,
        [
          [along, -170],
          ...[...laterals].reverse().map((lateral) => [along, -lateral] as const),
          ...laterals.map((lateral) => [along, lateral] as const),
          [along, 170],
        ],
        'residential',
      ),
    );
  }
  // A parking aisle, and a footprint the map draws over a street.
  streets.push(
    streetBeside(
      profile,
      origin,
      [
        [1_380, 66],
        [1_440, 66],
        [1_440, 84],
        [1_380, 84],
      ],
      'service',
    ),
  );
  buildings.push(buildingBeside(profile, origin, [rectangleBeside(1_620, 100, 12, 12)], 8));
  return {
    profile,
    origin,
    corridor: {
      routeId: 'neighbourhood',
      origin,
      covered: () => true,
      coveredBoxes: [boxAboutRoad(heading, length)],
      landUse: [
        landBeside(
          profile,
          origin,
          'landuse',
          'residential',
          NEIGHBOURHOOD_FROM - 50,
          NEIGHBOURHOOD_TO + 50,
          -180,
          180,
        ),
      ],
      buildings,
      paths: [],
      streets,
    },
  };
}

/** How long {@link neighbourhoodFixture}'s road is unless it is asked for another, metres: **3 000**. */
export const NEIGHBOURHOOD_ROAD_METRES = 3_000;

/**
 * The box, square to the axes, of everything within 1 000 m either side of a
 * straight road of `length` metres that starts at the origin and runs
 * `heading` degrees east of north, and within 500 m of either end of it. For
 * a road running north it is the box the fixtures here are covered by:
 * 1 000 m either side, from 500 m behind to 500 m past.
 */
function boxAboutRoad(heading: number, length: number): WorldCorridor['coveredBoxes'][number] {
  const turn = (heading * Math.PI) / 180;
  const box = {
    minX: Number.POSITIVE_INFINITY,
    maxX: Number.NEGATIVE_INFINITY,
    minZ: Number.POSITIVE_INFINITY,
    maxZ: Number.NEGATIVE_INFINITY,
  };
  for (const along of [-500, length + 500]) {
    for (const lateral of [-1_000, 1_000]) {
      // Local `x` is west and `z` north (`terrain.ts` §`localGroundPosition`),
      // and the road's normal is its right (§`drawnRoadFrame`).
      const x = -along * Math.sin(turn) - lateral * Math.cos(turn);
      const z = along * Math.cos(turn) - lateral * Math.sin(turn);
      box.minX = Math.min(box.minX, x);
      box.maxX = Math.max(box.maxX, x);
      box.minZ = Math.min(box.minZ, z);
      box.maxZ = Math.max(box.maxZ, z);
    }
  }
  return box;
}

/** Where {@link neighbourhoodFixture}'s streets start along its road, metres: **900**. */
export const NEIGHBOURHOOD_FROM = 900;

/** Where they end: **2 100**. */
export const NEIGHBOURHOOD_TO = 2_100;

/**
 * #2660's fixture: railways across 3 km of level road, for the owner's
 * by-eye frames (`?town=rail`). **Lines from arithmetic, no real place.**
 *
 * - **1 200 m**: a main line square across the road, at grade, on a strip
 *   of `railway` land 30 m wide, with houses' `residential` land either side.
 * - **1 700 m**: a second line at grade, crossing at 60°.
 * - **2 000 m**: a line on a bridge, the control: no level crossing.
 *
 * Since #3253, for the track itself (`rail-track.ts`):
 *
 * - the crossing at 1 200 m is **tagged** with lights and gates
 *   (`WorldCorridor.railCrossings`), and the one at 1 700 m is not, so it is
 *   a crossbuck alone;
 * - **1 450 m**: a `disused` line square across the road: rusted and grown
 *   over, and no sign at its crossing;
 * - **2 250 m to 2 850 m**: a line beside the road, 14 m off its left, that
 *   never crosses it.
 *
 * Since the tablet check on #3270, the two shapes a real map has and the
 * lines above did not:
 *
 * - **600 m**: a bridge mapped short, as a real one is: a line at grade each
 *   side, cut 7 m off the road's centreline where a bridge 14 m long takes
 *   over. No level crossing, and no sign under it.
 * - **800 m**: a double track square across the road at grade, its lines
 *   4.5 m apart: a crossbuck before the nearest rail each way.
 */
export function railFixture(latitude = FIXTURE_LATITUDE): {
  readonly profile: RouteProfile;
  readonly origin: CorridorOrigin;
  readonly corridor: WorldCorridor;
} {
  const profile = northRoute(3_000, () => 10, { latitude });
  const origin = corridorOrigin(profile);
  const land = (kind: string, from: number, to: number, near: number, far: number) =>
    landBeside(profile, origin, 'landuse', kind, from, to, near, far);
  /** A straight line across the road at `along`, `angle` degrees from square, 200 m each side. */
  const across = (along: number, angle: number): Float32Array => {
    const lean = Math.tan((angle * Math.PI) / 180) * 200;
    return ringBeside(profile, origin, [
      [along - lean, -200],
      [along + lean, 200],
    ]);
  };
  const tagged = ringBeside(profile, origin, [[1_200, 0]]);
  return {
    profile,
    origin,
    corridor: {
      routeId: 'rail',
      origin,
      covered: () => true,
      coveredBoxes: [{ minX: -1_000, maxX: 1_000, minZ: -500, maxZ: 3_500 }],
      landUse: [
        land('railway', 1_185, 1_215, -200, -6),
        land('railway', 1_185, 1_215, 6, 200),
        land('residential', 1_000, 1_185, -200, -6),
        land('residential', 1_215, 1_500, 6, 200),
      ],
      buildings: [],
      paths: [],
      streets: [],
      rails: [
        { kindDetail: 'rail', grade: 'ground', line: across(1_200, 0) },
        { kindDetail: 'rail', grade: 'ground', line: across(1_700, 30) },
        { kindDetail: 'rail', grade: 'bridge', line: across(2_000, 0) },
        { kindDetail: 'disused', grade: 'ground', line: across(1_450, 0) },
        {
          kindDetail: 'rail',
          grade: 'ground',
          line: ringBeside(profile, origin, [
            [600, -200],
            [600, -7],
          ]),
        },
        {
          kindDetail: 'rail',
          grade: 'bridge',
          line: ringBeside(profile, origin, [
            [600, -7],
            [600, 7],
          ]),
        },
        {
          kindDetail: 'rail',
          grade: 'ground',
          line: ringBeside(profile, origin, [
            [600, 7],
            [600, 200],
          ]),
        },
        { kindDetail: 'rail', grade: 'ground', line: across(800, 0) },
        { kindDetail: 'rail', grade: 'ground', line: across(804.5, 0) },
        {
          kindDetail: 'rail',
          grade: 'ground',
          line: ringBeside(profile, origin, [
            [2_250, -14],
            [2_850, -14],
          ]),
        },
      ],
      railCrossings: [
        { x: tagged[0] as number, z: tagged[1] as number, lights: true, gates: true },
      ],
    },
  };
}

/**
 * #2696's fixture: houses on residential land, each with a back corner on a
 * yard, beside 3 km of level road, for the owner's by-eye frames
 * (`?town=yards`). **Rectangles from arithmetic, no real place.** On the
 * right, 30 m to 40 m back, a house every 60 m from 1 000 m whose back
 * corner stands on a `garden`, `grass`, `village_green` and `allotments`,
 * then one on a `park`, the control, which is dropped.
 */
export function yardsFixture(latitude = FIXTURE_LATITUDE): {
  readonly profile: RouteProfile;
  readonly origin: CorridorOrigin;
  readonly corridor: WorldCorridor;
} {
  const profile = northRoute(3_000, () => 10, { latitude });
  const origin = corridorOrigin(profile);
  const land = (kind: string, from: number, to: number, near: number, far: number) =>
    landBeside(profile, origin, 'landuse', kind, from, to, near, far);
  const kinds = ['garden', 'grass', 'village_green', 'allotments', 'park'];
  return {
    profile,
    origin,
    corridor: {
      routeId: 'yards',
      origin,
      covered: () => true,
      coveredBoxes: [{ minX: -1_000, maxX: 1_000, minZ: -500, maxZ: 3_500 }],
      landUse: [
        land('residential', 950, 1_350, 8, 200),
        ...kinds.map((kind, index) => land(kind, 1_001 + index * 60, 1_030 + index * 60, 34, 70)),
      ],
      buildings: kinds.map((_, index) =>
        buildingBeside(profile, origin, [rectangleBeside(1_000 + index * 60, 35, 12, 10)]),
      ),
      paths: [],
      streets: [],
    },
  };
}

/**
 * #3252's fixture: every setting the scenery plan names beside 3 km of level
 * road, and the grounds its fences and its noise barrier stand beside, for
 * the owner's by-eye frames (`?town=scenery`). **Rectangles and one straight
 * line from arithmetic, no real place.**
 *
 * - **Right, 900–1 100 m**: allotments, 12 m to 80 m back — a timber fence.
 * - **Right, 1 100–1 300 m**: a park, from 4 m back.
 * - **Right, 1 300–1 700 m**: residential land, 8 m to 120 m back, and from
 *   1 200 m to 2 400 m a highway 40 m out along the road — a noise barrier
 *   where the houses are, and none through the field after them.
 * - **Right, 1 720–1 880 m**: a garden, 6 m to 30 m back — a clipped hedge (#3320).
 * - **Right, 1 900–2 300 m**: a field, the same shape.
 * - **Left, 900–1 300 m**: a field with a wood behind it from 60 m.
 * - **Left, 1 300–1 700 m**: a wood from 4 m back.
 * - **Left, 1 700–2 300 m**: a park, then open ground no land use names.
 */
export function sceneryFixture(latitude = FIXTURE_LATITUDE): {
  readonly profile: RouteProfile;
  readonly origin: CorridorOrigin;
  readonly corridor: WorldCorridor;
} {
  const profile = northRoute(3_000, () => 10, { latitude });
  const origin = corridorOrigin(profile);
  const land = (kind: string, from: number, to: number, near: number, far: number) =>
    landBeside(profile, origin, 'landuse', kind, from, to, near, far);
  return {
    profile,
    origin,
    corridor: {
      routeId: 'scenery',
      origin,
      covered: () => true,
      coveredBoxes: [{ minX: -1_000, maxX: 1_000, minZ: -500, maxZ: 3_500 }],
      landUse: [
        land('allotments', 900, 1_100, 12, 80),
        land('park', 1_100, 1_300, 4, 200),
        land('residential', 1_300, 1_700, 8, 120),
        land('garden', 1_720, 1_880, 6, 30),
        land('farmland', 1_900, 2_300, 8, 120),
        land('farmland', 900, 1_300, -60, -4),
        land('wood', 900, 1_300, -300, -60),
        land('wood', 1_300, 1_700, -300, -4),
        land('park', 1_700, 2_000, -300, -4),
      ],
      buildings: [],
      paths: [],
      streets: [
        {
          ...streetBeside(
            profile,
            origin,
            [
              [1_200, 40],
              [2_400, 40],
            ],
            'motorway',
          ),
          kind: 'highway',
        },
      ],
    },
  };
}

/**
 * #3286's fixture: a rural road between pasture and arable fields, for the
 * owner's by-eye frames (`?town=pasture`, whose before is
 * `levers=-field-life`; a `date=` in September or October for the bales).
 * No real place, no building.
 *
 * - **Right, 900–1 500 m**: a meadow from 4 m back to 300 m.
 * - **Right, 1 500–1 600 m**: a wood, from 4 m back.
 * - **Right, 1 600–2 200 m**: grassland, the same shape.
 * - **Left, 900–1 450 m**: farmland from 4 m back, then a wood to 1 550 m,
 *   then farmland again to 2 200 m — where each field starts past the wood,
 *   its gate is in the roadside.
 *
 * ⚠️ **Every field reaches 4 m from the road's line**, the owner's finding of
 * 2026-11-28 on #3384: mapped from 8 m back, no field reached the roadside
 * and the fixture showed no gate. `countryside.test.ts` holds a gate past
 * each wood, on this fixture.
 */
export function pastureFixture(latitude = FIXTURE_LATITUDE): {
  readonly profile: RouteProfile;
  readonly origin: CorridorOrigin;
  readonly corridor: WorldCorridor;
} {
  const profile = northRoute(3_000, () => 10, { latitude });
  const origin = corridorOrigin(profile);
  const land = (kind: string, from: number, to: number, near: number, far: number) =>
    landBeside(profile, origin, 'landuse', kind, from, to, near, far);
  return {
    profile,
    origin,
    corridor: {
      routeId: 'pasture',
      origin,
      covered: () => true,
      coveredBoxes: [{ minX: -1_000, maxX: 1_000, minZ: -500, maxZ: 3_500 }],
      landUse: [
        land('meadow', 900, 1_500, 4, 300),
        land('wood', 1_500, 1_600, 4, 300),
        land('grassland', 1_600, 2_200, 4, 300),
        land('farmland', 900, 1_450, -300, -4),
        land('wood', 1_450, 1_550, -300, -4),
        land('farmland', 1_550, 2_200, -300, -4),
      ],
      buildings: [],
      paths: [],
      streets: [],
    },
  };
}

/**
 * #2688's fixture: pitches and a playground beside 3 km of level road, for
 * the owner's by-eye frames (`?town=fields`, whose before is
 * `levers=-park-dressing`). **Rectangles from arithmetic, no real place.**
 *
 * - **Right, 1 000–1 100 m**: a soccer pitch, 15 m to 75 m back.
 * - **Left, 1 150–1 250 m**: a baseball diamond's fan, home plate nearest the road.
 * - **Right, 1 300–1 336 m**: two tennis courts side by side.
 * - **Left, 1 400–1 430 m**: a basketball court.
 * - **Right, 1 480–1 500 m**: a playground.
 * - **Left, 1 550–1 650 m**: a pitch with no sport, the lines alone.
 */
export function fieldsFixture(latitude = FIXTURE_LATITUDE): {
  readonly profile: RouteProfile;
  readonly origin: CorridorOrigin;
  readonly corridor: WorldCorridor;
} {
  const profile = northRoute(3_000, () => 10, { latitude });
  const origin = corridorOrigin(profile);
  const land = (
    kind: string,
    from: number,
    to: number,
    near: number,
    far: number,
    sport?: PitchSport,
  ): LandUseFeature => ({
    ...landBeside(profile, origin, 'landuse', kind, from, to, near, far),
    ...(sport === undefined ? {} : { sport }),
  });
  return {
    profile,
    origin,
    corridor: {
      routeId: 'fields',
      origin,
      covered: () => true,
      coveredBoxes: [{ minX: -1_000, maxX: 1_000, minZ: -500, maxZ: 3_500 }],
      landUse: [
        land('park', 950, 1_700, 8, 200),
        land('park', 950, 1_700, -8, -200),
        land('pitch', 1_000, 1_100, 15, 75, 'soccer'),
        {
          layer: 'landuse',
          kind: 'pitch',
          sport: 'baseball',
          rings: [
            ringBeside(profile, origin, [
              [1_200, -15],
              [1_150, -110],
              [1_250, -110],
            ]),
          ],
        },
        land('pitch', 1_300, 1_336, 15, 33, 'tennis'),
        land('pitch', 1_300, 1_336, 35, 53, 'tennis'),
        land('pitch', 1_400, 1_430, -15, -31, 'basketball'),
        land('playground', 1_480, 1_500, 14, 30),
        land('pitch', 1_550, 1_650, -15, -75),
      ],
      buildings: [],
      paths: [],
      streets: [],
    },
  };
}

/**
 * #2695's fixture: unpaved ways leaving 3 km of level road through fields,
 * for the owner's by-eye frames (`?town=tracks`). **Lines from arithmetic,
 * no real place.**
 *
 * - **Right, 1 100 m**: a farm track, square to the road.
 * - **Left, 1 250 m**: a bridleway, leaning forward at 60°.
 * - **Right, 1 400 m**: a residential street, the control: tarmac, a give-way line.
 */
export function tracksFixture(latitude = FIXTURE_LATITUDE): {
  readonly profile: RouteProfile;
  readonly origin: CorridorOrigin;
  readonly corridor: WorldCorridor;
} {
  const profile = northRoute(3_000, () => 10, { latitude });
  const origin = corridorOrigin(profile);
  const land = (kind: string, from: number, to: number, near: number, far: number) =>
    landBeside(profile, origin, 'landuse', kind, from, to, near, far);
  return {
    profile,
    origin,
    corridor: {
      routeId: 'tracks',
      origin,
      covered: () => true,
      coveredBoxes: [{ minX: -1_000, maxX: 1_000, minZ: -500, maxZ: 3_500 }],
      landUse: [land('farmland', 900, 1_600, 6, 300), land('farmland', 900, 1_600, -6, -300)],
      buildings: [],
      paths: [
        {
          kind: 'path',
          kindDetail: 'track',
          line: ringBeside(profile, origin, [
            [1_100, 0],
            [1_100, 200],
          ]),
        },
        {
          kind: 'path',
          kindDetail: 'bridleway',
          line: ringBeside(profile, origin, [
            [1_250, 0],
            [1_250 + 100, -173],
          ]),
        },
      ],
      streets: [
        {
          kind: 'minor_road',
          kindDetail: 'residential',
          grade: 'ground',
          line: ringBeside(profile, origin, [
            [1_400, 0],
            [1_400, 200],
          ]),
        },
      ],
    },
  };
}

/** Where the kerbside town's every fifth front wall is mapped, metres from the road: inside the press's clearance. */
export const INSIDE_CLEARANCE_METRES = 2;

/**
 * The closest pass a map can make: houses and shops whose front walls stand
 * `ROAD_CLEARANCE_METRES` and a few centimetres from the road — the least the
 * press keeps (`footprint-buildings.ts` rule 3) — every 9 m along both sides
 * of the planner's route, round its bends, on residential land and then
 * commercial, one storey to four. Every fifth is mapped nearer still, its
 * front {@link INSIDE_CLEARANCE_METRES} from the road, which the press must
 * drop. What the press drops, it drops; what is left is what a ride draws.
 *
 * `near-field-street.test.ts` rides it, and since #1835 the browser gate's
 * `game-harness.ts` §`nearFieldStreetProbe` draws its closest pass.
 */
export function kerbsideFixture(options: { readonly mirrored?: boolean } = {}): {
  readonly profile: RouteProfile;
  readonly origin: CorridorOrigin;
  readonly corridor: WorldCorridor;
} {
  const profile = plannerRoute(options);
  const origin = corridorOrigin(profile);
  const heights = [3.5, 6, 9, 12] as const;
  const kept = ROAD_CLEARANCE_METRES + 0.05;
  const buildings = [];
  const half = profile.totalDistance / 2;
  for (let along = 20, index = 0; along < profile.totalDistance - 20; along += 9, index += 1) {
    const front = index % 5 === 4 ? INSIDE_CLEARANCE_METRES : kept;
    for (const side of [1, -1]) {
      const depth = 8;
      buildings.push(
        buildingBeside(
          profile,
          origin,
          [rectangleBeside(along, side * (front + depth / 2), 7, depth)],
          heights[index % heights.length],
        ),
      );
    }
  }
  return {
    profile,
    origin,
    corridor: {
      routeId: 'kerbside',
      origin,
      covered: () => true,
      coveredBoxes: [{ minX: -5_000, maxX: 5_000, minZ: -5_000, maxZ: 5_000 }],
      landUse: [
        landBeside(profile, origin, 'landuse', 'residential', 0, half, -40, 40),
        landBeside(profile, origin, 'landuse', 'commercial', half, profile.totalDistance, -40, 40),
      ],
      buildings,
      paths: [],
      streets: [],
    },
  };
}

/** One house of {@link houseStreetFixture}: its `(along, lateral)` corners about its middle, and its mapped height. */
interface StreetHouse {
  readonly corners: readonly (readonly [number, number])[];
  readonly height: number;
}

/** An L `long` along the road by `deep` across it, a quarter of it notched out of one corner. */
function ellAbout(long: number, deep: number): readonly (readonly [number, number])[] {
  const a = long / 2;
  const d = deep / 2;
  return [
    [-a, -d],
    [a, -d],
    [a, 0],
    [0, 0],
    [0, d],
    [-a, d],
  ];
}

/**
 * #1782's fixture: a street of US houses, one footprint for each of
 * `house-archetypes.ts`' archetypes in turn, for the owner's look pair
 * (`?town=houses`) and for the plans to be asserted over where the mixed town
 * has none of a kind. Along a level road from 1 000 m to 1 500 m, both sides,
 * on residential land, a house every 25 m, its middle 22 m out, square to the
 * road: a ranch 17 m along by 8 m deep and one storey; a Cape 10.5 by 8, one
 * storey; a bungalow 7.5 along by 13 deep, one storey; a Colonial 12 by 8.5,
 * two storeys; a Foursquare 9.5 by 9, two storeys; and a ranch as an L, 18 by
 * 9. Then from 1 700 m to 2 100 m, on land the map draws nothing on, a
 * farmhouse every 100 m either side, 11 along by 16 deep, two storeys, sparse
 * enough that #1633 reads the stretch rural. Nothing here is a real place.
 */
export function houseStreetFixture(latitude = FIXTURE_LATITUDE): {
  readonly profile: RouteProfile;
  readonly origin: CorridorOrigin;
  readonly corridor: WorldCorridor;
} {
  const profile = northRoute(3_000, () => 10, { latitude });
  const origin = corridorOrigin(profile);
  const street: readonly StreetHouse[] = [
    { corners: rectangleBeside(0, 0, 17, 8), height: 3.5 },
    { corners: rectangleBeside(0, 0, 10.5, 8), height: 3.5 },
    { corners: rectangleBeside(0, 0, 7.5, 13), height: 3.5 },
    { corners: rectangleBeside(0, 0, 12, 8.5), height: 6.5 },
    { corners: rectangleBeside(0, 0, 9.5, 9), height: 6.5 },
    { corners: ellAbout(18, 9), height: 3.5 },
  ];
  const buildings: BuildingFeature[] = [];
  const place = (house: StreetHouse, along: number, side: number): void => {
    const ring = house.corners.map(([a, n]) => [along + a, side * 22 + n] as const);
    buildings.push(buildingBeside(profile, origin, [ring], house.height));
  };
  let index = 0;
  for (let along = 1_000; along < 1_500; along += 25) {
    for (const side of [1, -1]) {
      place(street[index % street.length] as StreetHouse, along, side);
      index += 1;
    }
  }
  const farmhouse: StreetHouse = { corners: rectangleBeside(0, 0, 11, 16), height: 6.5 };
  for (let along = 1_700; along < 2_100; along += 100) {
    for (const side of [1, -1]) place(farmhouse, along, side);
  }
  return {
    profile,
    origin,
    corridor: {
      routeId: 'house-street',
      origin,
      covered: () => true,
      coveredBoxes: [{ minX: -1_000, maxX: 1_000, minZ: -500, maxZ: 3_500 }],
      landUse: [
        landBeside(profile, origin, 'landuse', 'residential', 950, 1_550, -70, 70),
        // The farmhouses' fields, behind them and across the road between them.
        landBeside(profile, origin, 'landuse', 'farmland', 1_650, 2_150, 32, 300),
        landBeside(profile, origin, 'landuse', 'farmland', 1_650, 2_150, -300, -32),
      ],
      buildings,
      paths: [],
      streets: [],
    },
  };
}

/** One house of {@link datedStreetFixture}: a {@link StreetHouse} and its mapped start year. */
export interface DatedHouse extends StreetHouse {
  readonly startYear: number | null;
}

/**
 * #1793's rows, in order along the road: a near-square two-storey house 9 m
 * along by 10.5 m deep — which #1782's bands admit, on a rural stretch, as a
 * farmhouse and as a Foursquare — dated 1915, 1965 and not at all; and a
 * one-storey bungalow 7.5 along by 13 deep dated 1960, which its era rules
 * out and so is ignored.
 */
export const DATED_HOUSES: readonly DatedHouse[] = [
  { corners: rectangleBeside(0, 0, 9, 10.5), height: 6.5, startYear: 1915 },
  { corners: rectangleBeside(0, 0, 9, 10.5), height: 6.5, startYear: 1965 },
  { corners: rectangleBeside(0, 0, 9, 10.5), height: 6.5, startYear: null },
  { corners: rectangleBeside(0, 0, 7.5, 13), height: 3.5, startYear: 1960 },
];

/**
 * #1793's fixture: a rural road of houses carrying #1789's `startYear`, for
 * the owner's look pair (`?town=dated`, whose before is `levers=-start-year`)
 * and for the plans to be asserted over. From 1 700 m to 2 100 m, on land the
 * map draws nothing on, a house every 50 m on the right and every 50 m on the
 * left, 25 m behind, its middle 22 m out, square to the road, each of
 * {@link DATED_HOUSES} in turn — sparse enough that #1633 reads the stretch
 * rural, as #1782's farmhouses are. Every year is synthetic, and nothing here
 * is a real place.
 */
export function datedStreetFixture(latitude = FIXTURE_LATITUDE): {
  readonly profile: RouteProfile;
  readonly origin: CorridorOrigin;
  readonly corridor: WorldCorridor;
} {
  const profile = northRoute(3_000, () => 10, { latitude });
  const origin = corridorOrigin(profile);
  const buildings: BuildingFeature[] = [];
  let index = 0;
  for (let along = 1_700; along < 2_100; along += 50) {
    for (const side of [1, -1]) {
      const house = DATED_HOUSES[index % DATED_HOUSES.length] as DatedHouse;
      const at = along + (side < 0 ? 25 : 0);
      const ring = house.corners.map(([a, n]) => [at + a, side * 22 + n] as const);
      buildings.push({
        ...buildingBeside(profile, origin, [ring], house.height),
        startYear: house.startYear,
      });
      index += 1;
    }
  }
  return {
    profile,
    origin,
    corridor: {
      routeId: 'dated-street',
      origin,
      covered: () => true,
      coveredBoxes: [{ minX: -1_000, maxX: 1_000, minZ: -500, maxZ: 3_500 }],
      landUse: [
        // The houses' fields, behind them and across the road between them.
        landBeside(profile, origin, 'landuse', 'farmland', 1_650, 2_150, 32, 300),
        landBeside(profile, origin, 'landuse', 'farmland', 1_650, 2_150, -300, -32),
      ],
      buildings,
      paths: [],
      streets: [],
    },
  };
}

/**
 * #1783's fixture: a main street and a commercial strip, for each of
 * `building-archetypes.ts`' archetypes, for the owner's look pair
 * (`?town=commercial`) and for the plans to be asserted over where the mixed
 * town has only main-street blocks. Along a level road:
 *
 * - from 1 000 m to 1 400 m, both sides, a block every 14 m, its middle 16 m
 *   out, 12 m along by 12 m deep, two or three storeys, on commercial land —
 *   close enough that #1633 reads the stretch a town;
 * - from 1 800 m to 2 600 m, on the road's right, a one-storey store every
 *   160 m, 40 m along by 15 m deep and 3.3 m high (too low for #1590's
 *   tallest shop front and its sign band both), its middle 40 m out, on
 *   commercial land,
 *   and between each pair a two-storey office 24 by 18, which no archetype's
 *   cue admits; on its left, garden apartments every 160 m, 36 m along by 14 m
 *   deep, two or three storeys, their middles 40 m out, on residential land —
 *   sparse enough that #1633 reads it no town.
 *
 * Nothing here is a real place.
 */
export function commercialStreetFixture(latitude = FIXTURE_LATITUDE): {
  readonly profile: RouteProfile;
  readonly origin: CorridorOrigin;
  readonly corridor: WorldCorridor;
} {
  const profile = northRoute(3_000, () => 10, { latitude });
  const origin = corridorOrigin(profile);
  const buildings: BuildingFeature[] = [];
  const place = (
    corners: readonly (readonly [number, number])[],
    along: number,
    lateral: number,
    height: number,
  ): void => {
    const ring = corners.map(([a, n]) => [along + a, lateral + n] as const);
    buildings.push(buildingBeside(profile, origin, [ring], height));
  };
  let index = 0;
  for (let along = 1_000; along < 1_400; along += 14) {
    for (const side of [1, -1]) {
      place(rectangleBeside(0, 0, 12, 12), along, side * 16, index % 2 === 0 ? 6.5 : 9.5);
      index += 1;
    }
  }
  for (let along = 1_800; along < 2_600; along += 160) {
    place(rectangleBeside(0, 0, 40, 15), along, 40, 3);
    place(rectangleBeside(0, 0, 24, 18), along + 80, 40, 6.5);
    place(rectangleBeside(0, 0, 36, 14), along, -40, index % 2 === 0 ? 6.5 : 9.5);
    index += 1;
  }
  return {
    profile,
    origin,
    corridor: {
      routeId: 'commercial-street',
      origin,
      covered: () => true,
      coveredBoxes: [{ minX: -1_000, maxX: 1_000, minZ: -500, maxZ: 3_500 }],
      landUse: [
        landBeside(profile, origin, 'landuse', 'commercial', 950, 1_450, -40, 40),
        landBeside(profile, origin, 'landuse', 'commercial', 1_750, 2_650, 15, 80),
        landBeside(profile, origin, 'landuse', 'residential', 1_750, 2_650, -80, -15),
      ],
      buildings,
      paths: [],
      streets: [],
    },
  };
}

/** One row of {@link typedStreetFixture}: what it is mapped as, and its footprints about the slot's middle. */
interface TypedRow {
  readonly row: string;
  readonly buildingType: BuildingType | null;
  readonly landmark: Landmark | null;
  readonly footprints: readonly (readonly (readonly [number, number])[])[];
  readonly height: number | null;
  /** How far out its middle stands, metres. */
  readonly lateral: number;
}

/** #1791's rows, in order along the road: a footprint, or three, for each row of the issue's table. */
const TYPED_ROWS: readonly TypedRow[] = [
  {
    row: 'house',
    buildingType: 'house',
    landmark: null,
    footprints: [rectangleBeside(0, 0, 12, 8.5)],
    height: 6.5,
    lateral: 22,
  },
  {
    row: 'bungalow',
    buildingType: 'bungalow',
    landmark: null,
    footprints: [rectangleBeside(0, 0, 7.5, 13)],
    height: 3.5,
    lateral: 22,
  },
  // A Cape's shape, which the bungalow alone being admitted leaves no archetype.
  {
    row: 'bungalow-capelike',
    buildingType: 'bungalow',
    landmark: null,
    footprints: [rectangleBeside(0, 0, 10.5, 8)],
    height: 3.5,
    lateral: 22,
  },
  {
    row: 'terrace',
    buildingType: 'terrace',
    landmark: null,
    footprints: [
      rectangleBeside(-6, 0, 6, 10),
      rectangleBeside(0, 0, 6, 10),
      rectangleBeside(6, 0, 6, 10),
    ],
    height: 9.5,
    lateral: 22,
  },
  {
    row: 'apartments',
    buildingType: 'apartments',
    landmark: null,
    footprints: [rectangleBeside(0, 0, 36, 14)],
    height: 6.5,
    lateral: 30,
  },
  // `residential`, two storeys over 300 m²: an apartment block.
  {
    row: 'residential-block',
    buildingType: 'residential',
    landmark: null,
    footprints: [rectangleBeside(0, 0, 36, 14)],
    height: 6.5,
    lateral: 30,
  },
  // A house of a garden apartment's shape, which untyped is one: a house.
  {
    row: 'house-large',
    buildingType: 'house',
    landmark: null,
    footprints: [rectangleBeside(0, 0, 30, 12)],
    height: 6.5,
    lateral: 30,
  },
  // One storey, which no garden apartment is: still no garage.
  {
    row: 'apartments-low',
    buildingType: 'apartments',
    landmark: null,
    footprints: [rectangleBeside(-11, 0, 18, 8), rectangleBeside(11, 0, 18, 8)],
    height: 3.5,
    lateral: 22,
  },
  {
    row: 'garage',
    buildingType: 'garage',
    landmark: null,
    footprints: [rectangleBeside(0, 0, 6, 6)],
    height: null,
    lateral: 20,
  },
  // Too far back for a driveway: its door alone.
  {
    row: 'garage-set-back',
    buildingType: 'garage',
    landmark: null,
    footprints: [rectangleBeside(0, 0, 6, 6)],
    height: null,
    lateral: 60,
  },
  // A row of lock-ups of a Richmond house's shape, which a house model fits untyped.
  {
    row: 'garages-long',
    buildingType: 'garages',
    landmark: null,
    footprints: [rectangleBeside(0, 0, 7, 19)],
    height: null,
    lateral: 22,
  },
  {
    row: 'shed',
    buildingType: 'shed',
    landmark: null,
    footprints: [rectangleBeside(0, 0, 4, 3.5)],
    height: null,
    lateral: 20,
  },
  {
    row: 'barn',
    buildingType: 'barn',
    landmark: null,
    footprints: [rectangleBeside(0, 0, 12, 18)],
    height: 7,
    lateral: 26,
  },
  {
    row: 'retail',
    buildingType: 'retail',
    landmark: null,
    footprints: [rectangleBeside(0, 0, 12, 12)],
    height: 6.5,
    lateral: 22,
  },
  {
    row: 'warehouse',
    buildingType: 'warehouse',
    landmark: null,
    footprints: [rectangleBeside(0, 0, 30, 20)],
    height: 8,
    lateral: 30,
  },
  // A Cape's shape on residential land: what a church must never be drawn as.
  {
    row: 'church',
    buildingType: 'church',
    landmark: 'worship',
    footprints: [rectangleBeside(0, 0, 10.5, 8)],
    height: 3.5,
    lateral: 22,
  },
  {
    row: 'school',
    buildingType: 'school',
    landmark: 'school',
    footprints: [rectangleBeside(0, 0, 30, 15)],
    height: 6.5,
    lateral: 28,
  },
  // The church's shape with no type: today's rule, a Cape.
  {
    row: 'untyped',
    buildingType: null,
    landmark: null,
    footprints: [rectangleBeside(0, 0, 10.5, 8)],
    height: 3.5,
    lateral: 22,
  },
];

/** The along-road spacing of {@link typedStreetFixture}'s rows, metres. */
const TYPED_ROW_METRES = 45;

/**
 * #1791's fixture: a street with a footprint for each row of the issue's
 * table, mapped with its `building_type` (and a church's and a school's
 * `landmark`), for the owner's look pair (`?town=typed` against
 * `levers=-building-type`) and for the plans to be asserted over. Along a
 * level road from 1 000 m, a row every 45 m, mirrored on both sides, every
 * footprint on residential land: a house, a bungalow, a bungalow of a Cape's
 * shape, a row of three terraced houses, an apartment block and a one-storey
 * one, a garage, a garage too far back for a driveway, a row of lock-ups of a
 * Richmond house's shape, a shed, a barn, a shop, a warehouse, a church of a
 * Cape's shape, a school, and the church's shape untyped. `rows` names each footprint of the corridor, in
 * its order. Nothing here is a real place.
 */
export function typedStreetFixture(latitude = FIXTURE_LATITUDE): {
  readonly profile: RouteProfile;
  readonly origin: CorridorOrigin;
  readonly corridor: WorldCorridor;
  readonly rows: readonly string[];
} {
  const profile = northRoute(3_000, () => 10, { latitude });
  const origin = corridorOrigin(profile);
  const buildings: BuildingFeature[] = [];
  const rows: string[] = [];
  TYPED_ROWS.forEach((each, index) => {
    const along = 1_000 + index * TYPED_ROW_METRES;
    for (const side of [1, -1]) {
      for (const corners of each.footprints) {
        const ring = corners.map(([a, n]) => [along + a, side * each.lateral + n] as const);
        buildings.push({
          ...buildingBeside(profile, origin, [ring], each.height),
          buildingType: each.buildingType,
          landmark: each.landmark,
        });
        rows.push(each.row);
      }
    }
  });
  const end = 1_000 + TYPED_ROWS.length * TYPED_ROW_METRES;
  return {
    profile,
    origin,
    corridor: {
      routeId: 'typed-street',
      origin,
      covered: () => true,
      coveredBoxes: [{ minX: -1_000, maxX: 1_000, minZ: -500, maxZ: 3_500 }],
      landUse: [landBeside(profile, origin, 'landuse', 'residential', 950, end, -70, 70)],
      buildings,
      paths: [],
      streets: [],
    },
    rows,
  };
}

/** One footprint of {@link poiStreetFixture}: what it is mapped as, and the POI class matched to it. */
export interface PoiRow {
  readonly row: string;
  readonly buildingType: BuildingType | null;
  readonly poi: PoiClass | undefined;
  readonly footprint: readonly (readonly [number, number])[];
  readonly height: number | null;
  /**
   * Where it stands instead of in a place of its own along the road: `metres`
   * further out than the row named, at the same distance along — a fuel
   * station's kiosk behind its canopy, as a forecourt has it.
   */
  readonly behind?: { readonly row: string; readonly metres: number };
}

/**
 * #2975's rows, along the road, each footprint's middle {@link POI_ROW_LATERAL}
 * metres out: an untyped shop, an untyped café, an untyped twin of the shop
 * with no POI, a fuel station's canopy with a mapped height and one without,
 * a fuel station's `retail` kiosk (behind the first canopy, since the owner's
 * hold of PR #2996: a station is its canopy AND its shop), a fuel POI on an
 * untyped footprint too big
 * for a canopy, a mapped house and a mapped garage with a shop's POI, which
 * keep their looks, and a block of flats with a café's.
 */
export const POI_ROWS: readonly PoiRow[] = [
  {
    row: 'shop',
    buildingType: null,
    poi: 'shop',
    footprint: rectangleBeside(0, 0, 14, 10),
    height: 4,
  },
  {
    row: 'cafe',
    buildingType: null,
    poi: 'cafe',
    footprint: rectangleBeside(0, 0, 14, 10),
    height: 4,
  },
  {
    row: 'no-poi',
    buildingType: null,
    poi: undefined,
    footprint: rectangleBeside(0, 0, 14, 10),
    height: 4,
  },
  {
    row: 'canopy',
    buildingType: null,
    poi: 'fuel',
    footprint: rectangleBeside(0, 0, 24, 14),
    height: 6.4,
  },
  {
    row: 'canopy-no-height',
    buildingType: null,
    poi: 'fuel',
    footprint: rectangleBeside(0, 0, 20, 12),
    height: null,
  },
  {
    row: 'kiosk',
    buildingType: 'retail',
    poi: 'fuel',
    footprint: rectangleBeside(0, 0, 14, 9),
    height: 4.5,
    // Behind the canopy with a mapped height, 4.5 m of forecourt between them.
    behind: { row: 'canopy', metres: 16 },
  },
  {
    row: 'fuel-too-big',
    buildingType: null,
    poi: 'fuel',
    footprint: rectangleBeside(0, 0, 50, 34),
    height: 6,
  },
  {
    row: 'house',
    buildingType: 'house',
    poi: 'shop',
    footprint: rectangleBeside(0, 0, 12, 8.5),
    height: 6.5,
  },
  {
    row: 'garage',
    buildingType: 'garage',
    poi: 'shop',
    footprint: rectangleBeside(0, 0, 7, 6),
    height: 3,
  },
  {
    row: 'flats',
    buildingType: 'apartments',
    poi: 'cafe',
    footprint: rectangleBeside(0, 0, 24, 14),
    height: 9.5,
  },
];

/** How far out each of {@link POI_ROWS}' footprints' middles stands, metres. */
export const POI_ROW_LATERAL = 26;

/** How far apart {@link POI_ROWS} stand along the road, metres. */
export const POI_ROW_METRES = 60;

/**
 * #2975's fixture: {@link POI_ROWS} along a level road from 1 000 m, both
 * sides, on residential land, each footprint carrying its POI class as the
 * decoder writes it (`BuildingFeature.poi`), for the owner's look pair
 * (`?town=pois` against `levers=-map-pois`) and for the plans to be asserted
 * over. `rows` names each footprint of the corridor, in its order. Nothing
 * here is a real place.
 */
export function poiStreetFixture(latitude = FIXTURE_LATITUDE): {
  readonly profile: RouteProfile;
  readonly origin: CorridorOrigin;
  readonly corridor: WorldCorridor;
  readonly rows: readonly string[];
} {
  const profile = northRoute(3_000, () => 10, { latitude });
  const origin = corridorOrigin(profile);
  const buildings: BuildingFeature[] = [];
  const rows: string[] = [];
  POI_ROWS.forEach((each, index) => {
    const place =
      each.behind === undefined
        ? index
        : POI_ROWS.findIndex((other) => other.row === each.behind?.row);
    const along = 1_000 + place * POI_ROW_METRES;
    const lateral = POI_ROW_LATERAL + (each.behind?.metres ?? 0);
    for (const side of [1, -1]) {
      const ring = each.footprint.map(([a, n]) => [along + a, side * lateral + n] as const);
      buildings.push({
        ...buildingBeside(profile, origin, [ring], each.height),
        buildingType: each.buildingType,
        ...(each.poi === undefined ? {} : { poi: each.poi }),
      });
      rows.push(each.row);
    }
  });
  const end = 1_000 + POI_ROWS.length * POI_ROW_METRES;
  return {
    profile,
    origin,
    corridor: {
      routeId: 'poi-street',
      origin,
      covered: () => true,
      coveredBoxes: [{ minX: -1_000, maxX: 1_000, minZ: -500, maxZ: 3_500 }],
      landUse: [landBeside(profile, origin, 'landuse', 'residential', 950, end, -70, 70)],
      buildings,
      paths: [],
      streets: [],
    },
    rows,
  };
}

/** One house of {@link mappedRoofStreetFixture}: a {@link StreetHouse} and the tags it carries. */
interface TaggedHouse extends StreetHouse {
  readonly tags: Partial<BuildingFields>;
}

/**
 * #1790's fixture: a street of houses each carrying the tags #1789 decodes,
 * for the owner's look pair (`?town=roofs`, whose before is
 * `levers=-mapped-roof-shape`) and for the plans to be asserted over. Along a
 * level road from 1 000 m to 1 500 m, both sides, on residential land, a house
 * every 25 m, its middle 22 m out, square to the road, each 12 m along by 8 m
 * deep and one storey unless named: every `roof:shape` in turn (a `pyramidal`
 * one on a 9 m square); a gable `across`, a gable facing 0° and one facing
 * 90°; a skillion facing 180°; a hipped L, 18 by 9; a gable 12 by 10 with
 * `roof:levels=1`; and a flat-roofed block 12 m high tagged
 * `building:levels=2`. Every tag is synthetic, and nothing here is a real
 * place.
 */
export function mappedRoofStreetFixture(latitude = FIXTURE_LATITUDE): {
  readonly profile: RouteProfile;
  readonly origin: CorridorOrigin;
  readonly corridor: WorldCorridor;
} {
  const profile = northRoute(3_000, () => 10, { latitude });
  const origin = corridorOrigin(profile);
  const house = (tags: Partial<BuildingFields>, corners = rectangleBeside(0, 0, 12, 8)) => ({
    corners,
    height: 3.5,
    tags,
  });
  const street: readonly TaggedHouse[] = [
    house({ roofShape: 'flat' }),
    house({ roofShape: 'gabled' }),
    house({ roofShape: 'hipped' }),
    house({ roofShape: 'pyramidal' }, rectangleBeside(0, 0, 9, 9)),
    house({ roofShape: 'skillion' }),
    house({ roofShape: 'half-hipped' }),
    house({ roofShape: 'gambrel' }),
    house({ roofShape: 'saltbox' }),
    house({ roofShape: 'side_hipped' }),
    house({ roofShape: 'mansard' }),
    house({ roofShape: 'gabled', roofOrientation: 'across' }),
    house({ roofShape: 'gabled', roofDirectionDegrees: 0 }),
    house({ roofShape: 'gabled', roofDirectionDegrees: 90 }),
    house({ roofShape: 'skillion', roofDirectionDegrees: 180 }),
    house({ roofShape: 'hipped' }, ellAbout(18, 9)),
    house({ roofShape: 'gabled', roofLevels: 1 }, rectangleBeside(0, 0, 12, 10)),
    { corners: rectangleBeside(0, 0, 12, 8), height: 12, tags: { levels: 2 } },
  ];
  const buildings: BuildingFeature[] = [];
  let index = 0;
  for (let along = 1_000; along < 1_500; along += 25) {
    for (const side of [1, -1]) {
      const each = street[index % street.length] as TaggedHouse;
      const ring = each.corners.map(([a, n]) => [along + a, side * 22 + n] as const);
      buildings.push({ ...buildingBeside(profile, origin, [ring], each.height), ...each.tags });
      index += 1;
    }
  }
  return {
    profile,
    origin,
    corridor: {
      routeId: 'mapped-roof-street',
      origin,
      covered: () => true,
      coveredBoxes: [{ minX: -1_000, maxX: 1_000, minZ: -500, maxZ: 3_500 }],
      landUse: [landBeside(profile, origin, 'landuse', 'residential', 950, 1_550, -70, 70)],
      buildings,
      paths: [],
      streets: [],
    },
  };
}

/**
 * #1792's palette indices the fixture names (`building-paint.ts` §`MAPPED_PALETTE`'s order,
 * which is the basemap profile's).
 */
const PALETTE_INDEX = {
  white: 0,
  darkGrey: 3,
  red: 11,
  yellow: 14,
  green: 15,
  lightBlue: 17,
  blue: 18,
} as const;

/**
 * #1792's fixture: a street of gabled houses each carrying #1789's colour and
 * material tags, for the owner's look pair (`?town=painted`, whose before is
 * `levers=-mapped-paint`) and for the plans to be asserted over. Along a level
 * road from 1 000 m to 1 500 m, both sides, on residential land, a house every
 * 25 m, its middle 22 m out, square to the road, each 12 m along by 8 m deep,
 * one storey and `roof:shape=gabled`, tagged in turn: every
 * `building:material` (`stone`, which no surface reads as, among them), every
 * `roof:material`, a coloured wall on brick, plaster, wood and metal, a
 * coloured roof on shingles, slate and metal, and two white clapboard houses
 * side by side, which the tag paints alike. Every tag is synthetic, and
 * nothing here is a real place.
 */
export function mappedPaintStreetFixture(latitude = FIXTURE_LATITUDE): {
  readonly profile: RouteProfile;
  readonly origin: CorridorOrigin;
  readonly corridor: WorldCorridor;
} {
  const profile = northRoute(3_000, () => 10, { latitude });
  const origin = corridorOrigin(profile);
  const street: readonly Partial<BuildingFields>[] = [
    { wallMaterial: 'brick' },
    { wallMaterial: 'wood' },
    { wallMaterial: 'plaster' },
    { wallMaterial: 'concrete' },
    { wallMaterial: 'metal' },
    { wallMaterial: 'stone' },
    { roofMaterial: 'asphalt' },
    { roofMaterial: 'slate' },
    { roofMaterial: 'roof_tiles' },
    { roofMaterial: 'metal' },
    { wallMaterial: 'brick', wallColour: PALETTE_INDEX.white },
    { wallMaterial: 'plaster', wallColour: PALETTE_INDEX.yellow },
    { wallMaterial: 'wood', wallColour: PALETTE_INDEX.lightBlue },
    { wallMaterial: 'metal', wallColour: PALETTE_INDEX.blue, roofMaterial: 'metal' },
    { roofMaterial: 'asphalt', roofColour: PALETTE_INDEX.darkGrey },
    { roofMaterial: 'slate', roofColour: PALETTE_INDEX.red },
    { roofMaterial: 'metal', roofColour: PALETTE_INDEX.green },
    { wallMaterial: 'wood', wallColour: PALETTE_INDEX.white },
    { wallMaterial: 'wood', wallColour: PALETTE_INDEX.white },
    { wallMaterial: 'wood', wallColour: PALETTE_INDEX.red, roofMaterial: 'slate' },
  ];
  const buildings: BuildingFeature[] = [];
  let index = 0;
  for (let along = 1_000; along < 1_500; along += 25) {
    for (const side of [1, -1]) {
      const tags = street[index % street.length] as Partial<BuildingFields>;
      const ring = rectangleBeside(along, side * 22, 12, 8);
      buildings.push({
        ...buildingBeside(profile, origin, [ring], 3.5),
        roofShape: 'gabled',
        ...tags,
      });
      index += 1;
    }
  }
  return {
    profile,
    origin,
    corridor: {
      routeId: 'mapped-paint-street',
      origin,
      covered: () => true,
      coveredBoxes: [{ minX: -1_000, maxX: 1_000, minZ: -500, maxZ: 3_500 }],
      landUse: [landBeside(profile, origin, 'landuse', 'residential', 950, 1_550, -70, 70)],
      buildings,
      paths: [],
      streets: [],
    },
  };
}

/** One footprint of {@link churchStreetFixture}: its name, corners about its slot, and height. */
export interface ChurchFootprint {
  readonly name: 'rectangle' | 'ell' | 'cross' | 'tall' | 'wide' | 'chapel' | 'notched';
  readonly corners: readonly (readonly [number, number])[];
  readonly height: number | null;
}

/**
 * #1794's church footprints, each about its slot's middle and its middle 40 m
 * out, its door's wall toward the road: a rectangular nave 12 m along the road
 * by 26 deep; an L, that nave with a 9 by 8 m vestry off its back corner; a
 * cross, a nave 10 by 30 with transepts 20 m across and 8 deep two thirds of
 * the way back; the rectangle with a mapped height of 35 m, which is its
 * spire's; a wide nave 30 by 40, whose ridge is high enough that its spire is
 * held at `CHURCH.highest`; and two a nave does not fit, though #2021's tower
 * does: a chapel 6 m along by 12 deep (72 m²), and an L of two 6 m wide
 * arms, 20 m each, 14 by 14 m cut from its back corner (204 m², rectangularity
 * 0.51).
 */
export const CHURCH_FOOTPRINTS: readonly ChurchFootprint[] = [
  { name: 'rectangle', corners: rectangleBeside(0, 0, 12, 26), height: 7 },
  {
    name: 'ell',
    corners: [
      [-6, -13],
      [6, -13],
      [6, 5],
      [15, 5],
      [15, 13],
      [-6, 13],
    ],
    height: 7,
  },
  {
    name: 'cross',
    corners: [
      [-5, -15],
      [5, -15],
      [5, 1],
      [10, 1],
      [10, 9],
      [5, 9],
      [5, 15],
      [-5, 15],
      [-5, 9],
      [-10, 9],
      [-10, 1],
      [-5, 1],
    ],
    height: 7,
  },
  { name: 'tall', corners: rectangleBeside(0, 0, 12, 26), height: 35 },
  { name: 'wide', corners: rectangleBeside(0, 0, 30, 40), height: 9 },
  { name: 'chapel', corners: rectangleBeside(0, 0, 6, 12), height: 6 },
  {
    name: 'notched',
    corners: [
      [-10, -10],
      [10, -10],
      [10, -4],
      [-4, -4],
      [-4, 10],
      [-10, 10],
    ],
    height: 7,
  },
];

/**
 * #1794's fixture: a street of mapped churches, each of {@link CHURCH_FOOTPRINTS}
 * in turn, for the owner's look pair (`?town=churches`, whose before is
 * `levers=-landmark-churches`) and for the plans to be asserted over. Along a
 * level road from 1 000 m, every 70 m, alternately on the right and the left
 * (`rows`, in order, with each one's side), its middle 40 m out (the wide one
 * 50 m), on residential land from 26 m out (none nearer the road, so no
 * village lot stands in front of them), each mapped `church`. Every tag is synthetic,
 * and nothing here is a real place.
 */
export function churchStreetFixture(latitude = FIXTURE_LATITUDE): {
  readonly profile: RouteProfile;
  readonly origin: CorridorOrigin;
  readonly corridor: WorldCorridor;
  readonly rows: readonly (readonly [ChurchFootprint['name'], side: number])[];
} {
  const profile = northRoute(3_000, () => 10, { latitude });
  const origin = corridorOrigin(profile);
  const buildings: BuildingFeature[] = [];
  const rows: (readonly [ChurchFootprint['name'], number])[] = [];
  CHURCH_FOOTPRINTS.forEach((church, index) => {
    const along = 1_000 + index * 70;
    const side = index % 2 === 0 ? 1 : -1;
    const out = church.name === 'wide' ? 50 : 40;
    // Its door's wall toward the road on either side: the corners' depth runs away from it.
    const ring = church.corners.map(([a, n]) => [along + a, side * (out + n)] as const);
    buildings.push({
      ...buildingBeside(profile, origin, [side > 0 ? ring : [...ring].reverse()], church.height),
      buildingType: 'church',
    });
    rows.push([church.name, side]);
  });
  return {
    profile,
    origin,
    corridor: {
      routeId: 'church-street',
      origin,
      covered: () => true,
      coveredBoxes: [{ minX: -1_000, maxX: 1_000, minZ: -500, maxZ: 3_500 }],
      // Residential land from 26 m out, which the churches stand on, and none nearer the
      // road, so no village lot stands between the road and them in the look pair's frames.
      landUse: [
        landBeside(profile, origin, 'landuse', 'residential', 950, 1_500, 26, 90),
        landBeside(profile, origin, 'landuse', 'residential', 950, 1_500, -90, -26),
      ],
      buildings,
      paths: [],
      streets: [],
    },
    rows,
  };
}

/** One footprint of {@link civicStreetFixture}: its name, corners about its slot, height and tags. */
export interface CivicFootprint {
  readonly name: 'hall' | 'flat-hall' | 'school' | 'small-hall' | 'thin-school';
  readonly corners: readonly (readonly [number, number])[];
  readonly height: number;
  readonly buildingType: BuildingType;
  readonly landmark: Landmark | null;
}

/**
 * #1795's civic footprints, each about its slot's middle and its middle 40 m
 * out, its door's wall toward the road: a town hall 21 m along the road by 14
 * deep (294 m², under a low hip), whose front `baysOf` counts six bays;
 * a flat-roofed one 30 by 16 mapped `civic` with the `townhall` landmark; a
 * school 36 by 12, two storeys, whose front counts ten; and two the block
 * does not fit: a town hall 9 by 10 m (90 m²) and a school that is an L of
 * two 6 m arms, 20 m each (rectangularity 0.51).
 */
export const CIVIC_FOOTPRINTS: readonly CivicFootprint[] = [
  {
    name: 'hall',
    corners: rectangleBeside(0, 0, 21, 14),
    height: 7,
    buildingType: 'townhall',
    landmark: null,
  },
  {
    name: 'flat-hall',
    corners: rectangleBeside(0, 0, 30, 16),
    height: 9,
    buildingType: 'civic',
    landmark: 'townhall',
  },
  {
    name: 'school',
    corners: rectangleBeside(0, 0, 36, 12),
    height: 7,
    buildingType: 'school',
    landmark: null,
  },
  {
    name: 'small-hall',
    corners: rectangleBeside(0, 0, 9, 10),
    height: 7,
    buildingType: 'townhall',
    landmark: null,
  },
  {
    name: 'thin-school',
    corners: [
      [-10, -10],
      [10, -10],
      [10, -4],
      [-4, -4],
      [-4, 10],
      [-10, 10],
    ],
    height: 7,
    buildingType: 'school',
    landmark: null,
  },
];

/**
 * #1795's fixture: a street of mapped town halls and schools, each of
 * {@link CIVIC_FOOTPRINTS} in turn, for the owner's look pair (`?town=civic`,
 * whose before is `levers=-landmark-civic`) and for the plans to be asserted
 * over. Along a level road from 1 000 m, every 70 m, alternately on the right
 * and the left (`rows`, in order, with each one's side), its middle 40 m out,
 * on residential land from 26 m out (none nearer the road, so no village lot
 * stands in front of them). Every tag is synthetic, and nothing here is a
 * real place.
 */
export function civicStreetFixture(latitude = FIXTURE_LATITUDE): {
  readonly profile: RouteProfile;
  readonly origin: CorridorOrigin;
  readonly corridor: WorldCorridor;
  readonly rows: readonly (readonly [CivicFootprint['name'], side: number])[];
} {
  const profile = northRoute(3_000, () => 10, { latitude });
  const origin = corridorOrigin(profile);
  const buildings: BuildingFeature[] = [];
  const rows: (readonly [CivicFootprint['name'], number])[] = [];
  CIVIC_FOOTPRINTS.forEach((civic, index) => {
    const along = 1_000 + index * 70;
    const side = index % 2 === 0 ? 1 : -1;
    const ring = civic.corners.map(([a, n]) => [along + a, side * (40 + n)] as const);
    buildings.push({
      ...buildingBeside(profile, origin, [side > 0 ? ring : [...ring].reverse()], civic.height),
      buildingType: civic.buildingType,
      landmark: civic.landmark,
    });
    rows.push([civic.name, side]);
  });
  return {
    profile,
    origin,
    corridor: {
      routeId: 'civic-street',
      origin,
      covered: () => true,
      coveredBoxes: [{ minX: -1_000, maxX: 1_000, minZ: -500, maxZ: 3_500 }],
      landUse: [
        landBeside(profile, origin, 'landuse', 'residential', 950, 1_400, 26, 90),
        landBeside(profile, origin, 'landuse', 'residential', 950, 1_400, -90, -26),
      ],
      buildings,
      paths: [],
      streets: [],
    },
    rows,
  };
}

/** One footprint of an {@link UntaggedRow}: its corners about the slot's middle, and a mapped type. */
interface UntaggedFootprint {
  readonly corners: readonly (readonly [number, number])[];
  readonly buildingType?: BuildingType;
}

/** One row of {@link untaggedStreetFixture}: the footprint the row is named for, and its neighbours. */
interface UntaggedRow {
  readonly row: string;
  /** The footprint the row is about. */
  readonly subject: UntaggedFootprint;
  /** The rest of the slot: a house, mostly. */
  readonly others: readonly UntaggedFootprint[];
  /** Service roads in the slot, each `(along, lateral)` pairs about its middle. */
  readonly service?: readonly (readonly (readonly [number, number])[])[];
}

/** {@link untaggedStreetFixture}'s house: 12 m along the road by 9 m deep, its front 17.5 m out. */
const FRONT_HOUSE: UntaggedFootprint = { corners: rectangleBeside(0, 22, 12, 9) };

/** #2023's rows, in order along the road. */
const UNTAGGED_ROWS: readonly UntaggedRow[] = [
  // A two-car garage behind a house: inferred a garage.
  { row: 'garage', subject: { corners: rectangleBeside(0, 40, 6, 6) }, others: [FRONT_HOUSE] },
  // An oblong one, 5 by 8 m, aspect 1.6: a garage too.
  {
    row: 'garage-oblong',
    subject: { corners: rectangleBeside(0, 40, 5, 8) },
    others: [FRONT_HOUSE],
  },
  // 4 by 3.5 m behind a house: a shed.
  { row: 'shed', subject: { corners: rectangleBeside(0, 42, 4, 3.5) }, others: [FRONT_HOUSE] },
  // And with no house near it: a shed is a shed anywhere.
  { row: 'shed-alone', subject: { corners: rectangleBeside(0, 60, 4, 3.5) }, others: [] },
  // Beside the house and nearer the street than it: not set back, so no garage.
  {
    row: 'garage-beside',
    subject: { corners: rectangleBeside(11, 20, 6, 6) },
    others: [FRONT_HOUSE],
  },
  // In front of a house that stands back: no garage.
  {
    row: 'garage-in-front',
    subject: { corners: rectangleBeside(0, 22, 6, 6) },
    others: [{ corners: rectangleBeside(0, 40, 12, 9) }],
  },
  // No house within 40 m: no garage.
  { row: 'garage-alone', subject: { corners: rectangleBeside(0, 40, 6, 6) }, others: [] },
  // 4 by 9 m, aspect 2.25: half a semi, not a garage.
  { row: 'garage-long', subject: { corners: rectangleBeside(0, 40, 4, 9) }, others: [FRONT_HOUSE] },
  // An L in a 6 m square, rectangularity 0.75: not a garage.
  {
    row: 'garage-ragged',
    subject: {
      corners: [
        [-3, 37],
        [3, 37],
        [3, 40],
        [0, 40],
        [0, 43],
        [-3, 43],
      ],
    },
    others: [FRONT_HOUSE],
  },
  // 9 by 9 m, 81 m²: too big for a garage.
  { row: 'garage-big', subject: { corners: rectangleBeside(0, 40, 9, 9) }, others: [FRONT_HOUSE] },
  // A garage's footprint mapped as a house: the mapped type wins.
  {
    row: 'mapped-house',
    subject: { corners: rectangleBeside(0, 40, 6, 6), buildingType: 'house' },
    others: [FRONT_HOUSE],
  },
  // A shed's footprint mapped as a house: the mapped type wins.
  {
    row: 'mapped-small-house',
    subject: { corners: rectangleBeside(0, 42, 4, 3.5), buildingType: 'house' },
    others: [FRONT_HOUSE],
  },
  // A three-car garage, 8 by 8.5 m, 68 m²: house-sized itself, and still a garage.
  {
    row: 'garage-three-car',
    subject: { corners: rectangleBeside(0, 42, 8, 8.5) },
    others: [FRONT_HOUSE],
  },
  // Two garages side by side behind a house: each a garage, neither the other's house.
  {
    row: 'garage-pair',
    subject: { corners: rectangleBeside(-3.5, 40, 6, 6) },
    others: [{ corners: rectangleBeside(3.5, 40, 6, 6) }, FRONT_HOUSE],
  },
  // Behind a 500 m² hall, which is no house: no garage.
  {
    row: 'garage-by-a-hall',
    subject: { corners: rectangleBeside(0, 40, 6, 6) },
    others: [{ corners: rectangleBeside(0, 22, 25, 20) }],
  },
  // Behind a house-sized footprint mapped as a shop, which is no house: no garage.
  {
    row: 'garage-by-a-shop',
    subject: { corners: rectangleBeside(0, 40, 6, 6) },
    others: [{ ...FRONT_HOUSE, buildingType: 'retail' }],
  },
  // A garage behind a house with a driveway, a service road, past both: the driveway is no street.
  {
    row: 'garage-driveway',
    subject: { corners: rectangleBeside(3, 40, 6, 6) },
    others: [FRONT_HOUSE],
    service: [
      [
        [8, 0],
        [8, 50],
      ],
    ],
  },
  // #2024: a barn's footprint behind a house, but in the village: no barn.
  {
    row: 'barn-in-village',
    subject: { corners: rectangleBeside(0, 70, 12, 15) },
    others: [FRONT_HOUSE],
  },
];

/** The along-road spacing of {@link untaggedStreetFixture}'s rows, metres: no row's house is within 40 m of the next's footprints. */
const UNTAGGED_ROW_METRES = 60;

/** #2024's rows, on the rural stretch beyond the village, in order along the road. */
const RURAL_ROWS: readonly UntaggedRow[] = [
  // 12 by 15 m, 180 m², 62.5 m back, behind a farmhouse: a barn.
  { row: 'barn', subject: { corners: rectangleBeside(0, 70, 12, 15) }, others: [FRONT_HOUSE] },
  // 20 by 16 m, 320 m², 52 m back: a pole building.
  {
    row: 'pole-building',
    subject: { corners: rectangleBeside(0, 60, 20, 16) },
    others: [FRONT_HOUSE],
  },
  // 32.5 m back: too near the street.
  {
    row: 'barn-near-street',
    subject: { corners: rectangleBeside(0, 40, 12, 15) },
    others: [FRONT_HOUSE],
  },
  // No house within 80 m.
  { row: 'barn-alone', subject: { corners: rectangleBeside(0, 70, 12, 15) }, others: [] },
  // In front of the farmhouse, which stands farther back — mapped, or it would be a barn itself.
  {
    row: 'barn-in-front',
    subject: { corners: rectangleBeside(0, 60, 12, 15) },
    others: [{ corners: rectangleBeside(0, 100, 12, 9), buildingType: 'house' }],
  },
  // 9 by 10 m, 90 m²: too small.
  {
    row: 'barn-small',
    subject: { corners: rectangleBeside(0, 70, 9, 10) },
    others: [FRONT_HOUSE],
  },
  // An L in a 12 by 15 m rectangle, rectangularity 0.75: too ragged.
  {
    row: 'barn-ragged',
    subject: {
      corners: [
        [-6, 62.5],
        [6, 62.5],
        [6, 70],
        [0, 70],
        [0, 77.5],
        [-6, 77.5],
      ],
    },
    others: [FRONT_HOUSE],
  },
  // A barn's footprint mapped as a house: the mapped type wins.
  {
    row: 'mapped-barnlike-house',
    subject: { corners: rectangleBeside(0, 70, 12, 15), buildingType: 'house' },
    others: [FRONT_HOUSE],
  },
];

/**
 * #2026's rows, on the main street before the village, in order along the
 * road: the road is mapped a tertiary street from 350 m to 620 m, and a
 * residential one past it.
 */
const COMMERCIAL_ROWS: readonly UntaggedRow[] = [
  // 40 by 30 m, 1 200 m², 25 m from the main street: commercial.
  { row: 'commercial', subject: { corners: rectangleBeside(0, 40, 40, 30) }, others: [] },
  // 40 by 25 m, 1 000 m²: commercial.
  {
    row: 'commercial-at-1000',
    subject: { corners: rectangleBeside(0, 40, 40, 25) },
    others: [],
  },
  // 36 by 25 m, 900 m²: too small.
  {
    row: 'commercial-small',
    subject: { corners: rectangleBeside(0, 40, 36, 25) },
    others: [],
  },
  // A shop's footprint mapped as a house: the mapped type wins.
  {
    row: 'commercial-mapped-house',
    subject: { corners: rectangleBeside(0, 40, 40, 30), buildingType: 'house' },
    others: [],
  },
  // 50 by 20 m, 60 m back from the main street: too far from it.
  { row: 'commercial-far', subject: { corners: rectangleBeside(0, 70, 50, 20) }, others: [] },
  // Past the main street's end, beside the residential street alone: no shop.
  {
    row: 'commercial-off-main',
    subject: { corners: rectangleBeside(0, 40, 40, 30) },
    others: [],
  },
];

/** Where {@link COMMERCIAL_ROWS} start along the road, metres, and their spacing; the last stands past the main street. */
const COMMERCIAL_FROM_METRES = 400;
const COMMERCIAL_ROW_METRES = 60;
/** Where the main street ends and the residential street starts, metres. */
const MAIN_STREET_END_METRES = 620;

/** Where {@link RURAL_ROWS} start along the road, metres, and their spacing: no row's house is within 80 m of the next's footprints. */
const RURAL_FROM_METRES = 2_150;
const RURAL_ROW_METRES = 100;

/**
 * #2023's fixture: a street of untagged footprints the inference rules are
 * asked about, for the owner's look pairs (`?town=untagged` against
 * `levers=-inferred-outbuildings`, since #2024 `levers=-inferred-barns` and
 * since #2026 `levers=-inferred-commercial`) and for the plans to be asserted
 * over. Since #2026 it opens with a main street, the road mapped a tertiary
 * street from 350 m to 620 m on residential land, and #2026's rows every 60 m
 * from 400 m: a 1 200 m² and a 1 000 m² footprint the rule calls commercial,
 * and a 900 m² one, one mapped as a house, one 60 m back and one past the
 * main street's end, which it must not.
 * Along a level road from 1 000 m, a row every 60 m, mirrored on both sides,
 * every footprint on residential land, and the road mapped as a residential
 * street down its middle: in most rows a house 12 m by 9 m, its front 17.5 m
 * out, and behind or beside it the row's subject — a garage, an oblong garage,
 * a shed, a shed with no house, and the footprints no rule may call: one
 * beside the house nearer the street, one in front of a house, one with no
 * house within 40 m, one too long, one too ragged, one too big, two mapped as
 * houses, one behind a hall and one behind a shop; a three-car garage, two
 * garages side by side, and a garage beside a driveway (a service road); and
 * since #2024 a barn's footprint behind a village house. Beyond the village,
 * from 2 150 m on land no polygon covers, a rural stretch of #2024's rows a
 * farmhouse and a footprint behind it every 100 m: a barn, a pole building,
 * and the footprints no rule may call — one too near the street, one with no
 * house within 80 m, one in front of its house, one too small, one too ragged
 * and one mapped as a house. `rows` names each
 * footprint of the corridor, in its order, and `subjects` says which are the
 * row's subject. Nothing here is a real place, and every type is synthetic.
 */
export function untaggedStreetFixture(latitude = FIXTURE_LATITUDE): {
  readonly profile: RouteProfile;
  readonly origin: CorridorOrigin;
  readonly corridor: WorldCorridor;
  readonly rows: readonly string[];
  readonly subjects: readonly boolean[];
} {
  const profile = northRoute(3_000, () => 10, { latitude });
  const origin = corridorOrigin(profile);
  const buildings: BuildingFeature[] = [];
  const rows: string[] = [];
  const subjects: boolean[] = [];
  const streets: StreetFeature[] = [];
  const end = 1_000 + UNTAGGED_ROWS.length * UNTAGGED_ROW_METRES;
  const ruralEnd = RURAL_FROM_METRES + RURAL_ROWS.length * RURAL_ROW_METRES;
  const street = (
    kindDetail: string,
    pairs: readonly (readonly [number, number])[],
    kind = 'minor_road',
  ): StreetFeature => ({
    kind,
    kindDetail,
    grade: 'ground',
    line: ringBeside(profile, origin, pairs),
  });
  streets.push(
    // #2026: a tertiary main street, then the residential street.
    street(
      'tertiary',
      [
        [350, 0],
        [MAIN_STREET_END_METRES, 0],
      ],
      'major_road',
    ),
    street('residential', [
      [MAIN_STREET_END_METRES, 0],
      [ruralEnd, 0],
    ]),
  );
  const placed: (readonly [UntaggedRow, number])[] = [
    ...COMMERCIAL_ROWS.map(
      (each, index) => [each, COMMERCIAL_FROM_METRES + index * COMMERCIAL_ROW_METRES] as const,
    ),
    ...UNTAGGED_ROWS.map((each, index) => [each, 1_000 + index * UNTAGGED_ROW_METRES] as const),
    ...RURAL_ROWS.map(
      (each, index) => [each, RURAL_FROM_METRES + index * RURAL_ROW_METRES] as const,
    ),
  ];
  placed.forEach(([each, along]) => {
    for (const side of [1, -1]) {
      for (const [at, footprint] of [each.subject, ...each.others].entries()) {
        const ring = footprint.corners.map(([a, n]) => [along + a, side * n] as const);
        buildings.push({
          ...buildingBeside(profile, origin, [ring]),
          buildingType: footprint.buildingType ?? null,
        });
        rows.push(each.row);
        subjects.push(at === 0);
      }
      for (const line of each.service ?? []) {
        streets.push(
          street(
            'service',
            line.map(([a, n]) => [along + a, side * n] as const),
          ),
        );
      }
    }
  });
  return {
    profile,
    origin,
    corridor: {
      routeId: 'untagged-street',
      origin,
      covered: () => true,
      coveredBoxes: [{ minX: -1_000, maxX: 1_000, minZ: -500, maxZ: 3_500 }],
      landUse: [landBeside(profile, origin, 'landuse', 'residential', 350, end, -80, 80)],
      buildings,
      paths: [],
      streets,
    },
    rows,
    subjects,
  };
}

/**
 * An FNV-1a over every plan's roof, pitch, storeys, dormers, garage, porch and
 * (`withPaint`) paint and every float of every role's triangles, in order: two
 * towns' plans hash alike only if the belt would upload the same bytes for
 * them. #1782's own copy is `house-archetypes.test.ts` §`fingerprint`; this
 * one is shared by the levers that hold a plan to a frozen record of `main`'s
 * (#1785's `-roof-variants` and the issues after it).
 */
export function planFingerprint(plans: readonly FootprintPlan[], withPaint = true): string {
  let hash = 0x81_1c_9d_c5;
  const mix = (word: number): void => {
    hash ^= word;
    hash = Math.imul(hash, 0x01_00_01_93) >>> 0;
  };
  const scalar = new Float32Array(1);
  const scalarBits = new Uint32Array(scalar.buffer);
  const value = (n: number): void => {
    scalar[0] = n;
    mix(scalarBits[0] as number);
  };
  for (const each of plans) {
    value(['flat', 'gable', 'hip'].indexOf(each.roof));
    value(each.pitchDegrees);
    value(each.storeys);
    value(each.dormers);
    value(each.garage ? 1 : 0);
    value(each.porch ? 1 : 0);
    if (withPaint) {
      value(each.paint.wall);
      value(each.paint.roof);
      value(each.paint.trim);
      value(each.paint.door);
    }
    for (const role of FOOTPRINT_ROLES) {
      const floats = each.triangles[role];
      // #2206: a role most plans leave empty, so a plan written before it hashes as it did.
      // #2848: and an apron, likewise.
      if ((role === 'spire' || role === 'apron') && floats.length === 0) continue;
      const bits = new Uint32Array(floats.buffer, floats.byteOffset, floats.length);
      mix(bits.length);
      for (const word of bits) mix(word);
    }
  }
  return hash.toString(16).padStart(8, '0');
}

/**
 * How far a plan's eaves overhang its walls across a slope, as the product
 * plans it — #1784: its archetype's own, or {@link EAVES_OVERHANG_METRES}.
 * Not for a plan made with `archetypePorches: false`, whose every overhang is
 * the constant. It reads the same table production does, so a test using it
 * checks consistency; the values themselves are pinned as literals in
 * `archetype-porches.test.ts`.
 */
export function eavesOverhangOf(plan: FootprintPlan): number {
  const eaves = archetypeFeaturesOf(plan.archetype)?.eaves ?? 'seeded';
  return eaves === 'seeded' ? EAVES_OVERHANG_METRES : eaves;
}

/** The named footprints of {@link nationalForestTownFixture}, and the verdict each must come to. */
export const NATIONAL_FOREST_TOWN_VERDICTS = {
  onResidential: 'kept',
  onForestOnly: 'kept',
  inNationalPark: 'kept',
  inNatureReserve: 'kept',
  inMappedWood: 'on-excluded-land',
} as const satisfies Readonly<Record<string, FootprintVerdict>>;

/**
 * #2657's fixture, shaped like the 2026-11-15 audit's Big Bear Lake: a town
 * whose whole stretch of road lies inside one `forest` square the size of a
 * z15 tile — a Forest Service boundary clipped to the tile, not a mapped wood.
 * Built from arithmetic only: nothing here is that place's data.
 *
 * Along 3 km of level road, the forest 1.2 km across its first 2.35 km.
 * Inside it: a `residential` block (300–700 m along, right), most of the town
 * on no land use but the forest (houses 1 000–1 600 m along, both sides, some
 * within the scenery's reach of the road, as at Big Bear, where 706 of 756
 * samples beside the road were forest), and a mapped `wood` with a house in
 * it, which ADR 0054 D-5.2 still drops. Past it, a `national_park` and a
 * `nature_reserve` with a house each. `named` holds one footprint of
 * each, {@link NATIONAL_FOREST_TOWN_VERDICTS}'s; `boundary` the forest's kind,
 * so a control can draw the same square as a mapped `wood`.
 */
export function nationalForestTownFixture(boundary = 'forest'): {
  readonly profile: RouteProfile;
  readonly origin: CorridorOrigin;
  readonly corridor: WorldCorridor;
  readonly named: Readonly<Record<keyof typeof NATIONAL_FOREST_TOWN_VERDICTS, BuildingFeature>>;
} {
  const profile = northRoute(3_000, () => 10);
  const origin = corridorOrigin(profile);
  const house = (along: number, lateral: number): BuildingFeature =>
    buildingBeside(profile, origin, [rectangleBeside(along, lateral, 10, 8)], 7);
  const named = {
    onResidential: house(500, 40),
    onForestOnly: house(1_300, 30),
    inNationalPark: house(2_500, 60),
    inNatureReserve: house(2_750, -60),
    inMappedWood: house(2_150, -100),
  };
  const town: BuildingFeature[] = [];
  for (let along = 340; along <= 660; along += 40) town.push(house(along, 80));
  for (let along = 1_000; along <= 1_600; along += 50) {
    town.push(house(along, 60), house(along, -18), house(along, -60));
  }
  return {
    profile,
    origin,
    corridor: {
      routeId: 'national-forest-town',
      origin,
      covered: () => true,
      coveredBoxes: [{ minX: -1_000, maxX: 1_000, minZ: -500, maxZ: 3_500 }],
      landUse: [
        landBeside(profile, origin, 'landuse', boundary, 10, 2_350, -600, 600),
        landBeside(profile, origin, 'landuse', 'residential', 300, 700, 20, 200),
        landBeside(profile, origin, 'landuse', 'wood', 2_000, 2_300, -220, -20),
        landBeside(profile, origin, 'landuse', 'national_park', 2_400, 2_600, 20, 220),
        landBeside(profile, origin, 'landuse', 'nature_reserve', 2_650, 2_850, -220, -20),
      ],
      buildings: [...Object.values(named), ...town],
      paths: [],
      streets: [],
    },
    named,
  };
}

/**
 * A plan's plinth, in triangles — #2761: what its far level draws beside the
 * walls and roof that `footprint-buildings.ts` §`FOOTPRINT_MAX_FAR_TRIANGLES`
 * caps, so a far house on a slope stands on the ground.
 */
export function plinthTriangles(plan: FootprintPlan): number {
  return plan.triangles.plinth.length / (3 * FOOTPRINT_VERTEX_FLOATS);
}

/**
 * #3287: the stretches of {@link settingsFixture}, in metres along its road —
 * whole windows of `urban-class.ts`' 100 m, each long enough to be a run of
 * its own, and the suburban and the commercial one inside the 900 m to
 * 2 100 m the realistic page's town rides.
 */
export const SETTINGS_STRETCHES = {
  rural: { from: 100, to: 1_100 },
  suburban: { from: 1_100, to: 1_600 },
  commercial: { from: 1_600, to: 2_100 },
} as const;

/** Land reaches past the urban sweep's ±250 m. */
const SETTINGS_REACH = 260;
/** The commercial land, either side: 61 of the sweep's 101 samples. */
const SETTINGS_COMMERCIAL_REACH = 150;
/**
 * A rural stretch's ribbon of built-up land, either side: 9 of the sweep's
 * 101 samples, under `urban-class.ts` §`RURAL_MAX_BUILT_UP`'s tenth, and wide
 * enough for a lot at the setback to stand on.
 */
const SETTINGS_RIBBON_REACH = 23;

/**
 * A road through three settings — #3287, and the realistic page's
 * `town=settings`: a straight level road with NO footprints, so every house
 * beside it is a lot (`settlements.ts` §`lotsAt`). Beside its first kilometre,
 * and again past 2 100 m, farmland with a ribbon of houses' land along the
 * road, too narrow to read as a village: `rural`. From 1 100 m residential
 * land: `village`, a suburb. From 1 600 m commercial land 150 m either side:
 * `town`. The class is `urban-class.ts`' own reading of that land.
 */
export function settingsFixture(latitude = FIXTURE_LATITUDE): {
  readonly profile: RouteProfile;
  readonly origin: CorridorOrigin;
  readonly corridor: WorldCorridor;
} {
  const profile = northRoute(3_000, () => 10, { latitude });
  const origin = corridorOrigin(profile);
  const land = (kind: string, from: number, to: number, near: number, far: number) =>
    landBeside(profile, origin, 'landuse', kind, from, to, near, far);
  const { rural, suburban, commercial } = SETTINGS_STRETCHES;
  const ribbon = (from: number, to: number): LandUseFeature[] => [
    land('farmland', from, to, SETTINGS_RIBBON_REACH, SETTINGS_REACH),
    land('farmland', from, to, -SETTINGS_REACH, -SETTINGS_RIBBON_REACH),
    land('residential', from, to, -SETTINGS_RIBBON_REACH, SETTINGS_RIBBON_REACH),
  ];
  return {
    profile,
    origin,
    corridor: {
      routeId: 'settings-fixture',
      origin,
      covered: () => true,
      coveredBoxes: [{ minX: -1_000, maxX: 1_000, minZ: -500, maxZ: 3_500 }],
      landUse: [
        ...ribbon(rural.from, rural.to),
        land('residential', suburban.from, suburban.to, -SETTINGS_REACH, SETTINGS_REACH),
        land(
          'commercial',
          commercial.from,
          commercial.to,
          -SETTINGS_COMMERCIAL_REACH,
          SETTINGS_COMMERCIAL_REACH,
        ),
        land(
          'residential',
          commercial.from,
          commercial.to,
          SETTINGS_COMMERCIAL_REACH,
          SETTINGS_REACH,
        ),
        land(
          'residential',
          commercial.from,
          commercial.to,
          -SETTINGS_REACH,
          -SETTINGS_COMMERCIAL_REACH,
        ),
        ...ribbon(commercial.to, 2_900),
      ],
      buildings: [],
      paths: [],
      streets: [],
    },
  };
}
