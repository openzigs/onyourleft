// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Corridors of known urban class for #1633's `urban-class.ts` — built from
 * arithmetic, in local metres, beside a straight level road from
 * `route-fixtures-testing.ts`. **No OpenStreetMap data, and nothing here is a
 * real place.**
 *
 * A corridor is a list of {@link UrbanStretch}es along the road, each one of
 * the kinds #1633's acceptance criteria name, and optionally stretches where
 * no map data was read ({@link UrbanFixtureOptions.uncovered}). Footprints are
 * 10 × 10 m squares in a grid laid out per 100 m window, so each window holds
 * the same coverage: `columns` along it by `rows` either side of the road,
 * from 12 m to 245 m out. #1633 sweeps 101 samples across, ±250 m, so a
 * window's land is 100 × 505 m and its coverage is
 * `2 × columns × rows × 100 / 50 500`.
 *
 * ⚠️ **Test support** — a file under `testing/`, which `check-wiring.mjs`
 * §`isTestSupport` reads as such: imported by Vitest suites and the browser
 * harness, and by nothing that ships.
 */

import type { RouteProfile } from '@onyourleft/domain';
import type { BuildingFeature, LandUseFeature, PlaceFeature } from '@onyourleft/map-features';

import { buildingBeside, landBeside, rectangleBeside } from '../footprint-fixtures-testing';
import { northRoute } from '../route-fixtures-testing';
import { corridorOrigin, type CorridorOrigin } from '../terrain';
import type { WorldCorridor } from '../world-data/corridor';

/**
 * - `rural`: farmland, no footprints;
 * - `village`: residential, about 8 % coverage of 2-storey (6 m) houses;
 * - `full-village`: the same at about 13 % coverage, just under a town's
 *   15 %, so a sweep that miscounts its own land by a fifth reads it as one;
 * - `thin-town`: residential, about 17 % coverage of 2-storey houses: a
 *   town, but under the place prior's 25 % (#1632);
 * - `town`: residential, about 26 % coverage of 2-storey houses;
 * - `city-height`: residential, about 44 % coverage of 2-storey houses, six
 *   of them 18 m (6 storeys) near the stretch's middle;
 * - `city-commerce`: about 39 % coverage with no heights mapped, on land 60 %
 *   commercial (±150 m of the road) and residential beyond.
 */
export type UrbanStretchKind =
  'rural' | 'village' | 'full-village' | 'thin-town' | 'town' | 'city-height' | 'city-commerce';

export interface UrbanStretch {
  readonly kind: UrbanStretchKind;
  /** Metres along the road; whole windows (multiples of 100 m) keep the coverage exact. */
  readonly from: number;
  readonly to: number;
}

export interface UrbanFixtureOptions {
  /** The road's length: 3 km by default. */
  readonly length?: number;
  /** Stretches along the road where no map data was read: no tile covers them. */
  readonly uncovered?: readonly { readonly from: number; readonly to: number }[];
  /**
   * #1632: place points, each `along` the road and `out` metres to its west.
   * None by default.
   */
  readonly places?: readonly (Pick<PlaceFeature, 'kind' | 'kindDetail' | 'populationRank'> & {
    readonly along: number;
    readonly out: number;
  })[];
  /** Where the road starts, degrees north (#1636, for the realistic page's `place`). */
  readonly latitude?: number;
}

/** A footprint's side, in metres. */
const SIDE = 10;
/** Footprints from this far out… */
const NEAREST = 12;
/** …to this far. */
const FARTHEST = 245;
/** Land use reaches past the sweep's ±250 m, so no sample lands on its edge. */
const LAND_REACH = 260;
/** The commercial land of `city-commerce`, either side: 61 of the sweep's 101 samples. */
const COMMERCIAL_REACH = 150;

/** Each kind's grid a window: footprints along it, and rows either side. */
const GRID: Readonly<Record<Exclude<UrbanStretchKind, 'rural'>, readonly [number, number]>> = {
  village: [3, 7],
  'full-village': [3, 11],
  'thin-town': [4, 11],
  town: [6, 11],
  'city-height': [8, 14],
  'city-commerce': [7, 14],
};

/** The height of every footprint but the towers: 6 m, two storeys. */
const HOUSE_METRES = 6;
/** A tower: 18 m, six storeys. */
const TOWER_METRES = 18;
/** How many towers a `city-height` stretch has. */
const TOWERS = 6;

/** A corridor of {@link UrbanStretch}es beside a straight, level road. */
export function urbanFixture(
  stretches: readonly UrbanStretch[],
  options: UrbanFixtureOptions = {},
): {
  readonly profile: RouteProfile;
  readonly origin: CorridorOrigin;
  readonly corridor: WorldCorridor;
} {
  const length = options.length ?? 3_000;
  const profile = northRoute(
    length,
    () => 10,
    options.latitude === undefined ? {} : { latitude: options.latitude },
  );
  const origin = corridorOrigin(profile);
  const landUse: LandUseFeature[] = [];
  const buildings: BuildingFeature[] = [];
  const land = (kind: string, from: number, to: number, near: number, far: number): void => {
    landUse.push(landBeside(profile, origin, 'landuse', kind, from, to, near, far));
  };
  for (const stretch of stretches) {
    const { kind, from, to } = stretch;
    if (kind === 'rural') {
      land('farmland', from, to, -LAND_REACH, LAND_REACH);
      continue;
    }
    if (kind === 'city-commerce') {
      land('commercial', from, to, -COMMERCIAL_REACH, COMMERCIAL_REACH);
      land('residential', from, to, COMMERCIAL_REACH, LAND_REACH);
      land('residential', from, to, -LAND_REACH, -COMMERCIAL_REACH);
    } else {
      land('residential', from, to, -LAND_REACH, LAND_REACH);
    }
    const [columns, rows] = GRID[kind];
    const middle = Math.floor((from + to) / 2 / 100) * 100;
    let towers = kind === 'city-height' ? TOWERS : 0;
    for (let window = from; window < to; window += 100) {
      for (let column = 0; column < columns; column += 1) {
        const along = window + ((column + 0.5) * 100) / columns;
        for (let row = 0; row < rows; row += 1) {
          const out = NEAREST + SIDE / 2 + (row * (FARTHEST - NEAREST - SIDE)) / (rows - 1);
          for (const side of [1, -1]) {
            let height: number | null = kind === 'city-commerce' ? null : HOUSE_METRES;
            // The towers: the first six of the middle window's.
            if (towers > 0 && window === middle) {
              height = TOWER_METRES;
              towers -= 1;
            }
            buildings.push(
              buildingBeside(
                profile,
                origin,
                [rectangleBeside(along, out * side, SIDE, SIDE)],
                height,
              ),
            );
          }
        }
      }
    }
  }
  // A north road: its local `z` is the distance along it, so a stretch's
  // tiles are a box from `from` to `to` in `z`.
  const gaps = [...(options.uncovered ?? [])].sort((a, b) => a.from - b.from);
  const coveredBoxes: { minX: number; maxX: number; minZ: number; maxZ: number }[] = [];
  let start = -500;
  for (const gap of gaps) {
    coveredBoxes.push({ minX: -1_000, maxX: 1_000, minZ: start, maxZ: gap.from });
    start = gap.to;
  }
  coveredBoxes.push({ minX: -1_000, maxX: 1_000, minZ: start, maxZ: length + 500 });
  return {
    profile,
    origin,
    corridor: {
      routeId: 'urban-fixture',
      origin,
      covered: (_x, z) => !gaps.some((gap) => z >= gap.from && z < gap.to),
      coveredBoxes,
      landUse,
      buildings,
      paths: [],
      streets: [],
      // A north road: `x` is metres west of it and `z` the distance along it.
      places: (options.places ?? []).map(({ along, out, ...place }) => ({
        ...place,
        x: out,
        z: along,
      })),
    },
  };
}

/**
 * A city centre — #1636: a `city-height` stretch from 900 m to 2 100 m (the
 * realistic page's town), rural land either side, and two more towers in it
 * 40 m left of the road, a 16 m square each: 27 m high (nine storeys, a
 * curtain wall) at 1 430 m and 24 m (eight) at 1 570 m.
 */
export function cityCentreFixture(latitude?: number): ReturnType<typeof urbanFixture> {
  const fixture = urbanFixture(
    [
      { kind: 'rural', from: 100, to: 900 },
      { kind: 'city-height', from: 900, to: 2_100 },
      { kind: 'rural', from: 2_100, to: 2_900 },
    ],
    latitude === undefined ? {} : { latitude },
  );
  const { profile, origin } = fixture;
  return {
    ...fixture,
    corridor: {
      ...fixture.corridor,
      buildings: [
        ...fixture.corridor.buildings,
        buildingBeside(profile, origin, [rectangleBeside(1_430, -40, 16, 16)], 27),
        buildingBeside(profile, origin, [rectangleBeside(1_570, -40, 16, 16)], 24),
      ],
    },
  };
}

/**
 * A city seen from a long way off — #4643: open farmland to 1 300 m, and then
 * a grid of blocks to 2 500 m, low at its edge and rising to towers of 70 m in
 * the middle (1 900 m), with a lone farm at 700 m.
 */
export function skylineFixture(latitude?: number): ReturnType<typeof urbanFixture> {
  const from = 1_300;
  const to = 2_500;
  const fixture = urbanFixture(
    [
      { kind: 'rural', from: 100, to: from },
      { kind: 'rural', from: to, to: 2_900 },
    ],
    latitude === undefined ? {} : { latitude },
  );
  const { profile, origin } = fixture;
  const buildings = [buildingBeside(profile, origin, [rectangleBeside(700, 60, 16, 9)], 6)];
  for (let along = from + 20; along < to; along += 40) {
    for (let row = 0; row < 6; row += 1) {
      for (const side of [1, -1]) {
        const out = 26 + row * 38;
        // From 0 at the city's edge to 1 in the middle of it.
        const middle = 1 - Math.abs(along - 1_900) / 600;
        // A tower one block in three, by arithmetic, and lower ones between.
        const tall = (along / 20 + row * 5 + (side + 1)) % 3 === 0;
        const height = 7 + 21 * middle + (tall ? 42 * middle * middle : 0);
        const wide = 14 + ((along / 20 + row) % 4) * 4;
        buildings.push(
          buildingBeside(
            profile,
            origin,
            [rectangleBeside(along, out * side, wide, 18)],
            Math.round(height),
          ),
        );
      }
    }
  }
  return {
    ...fixture,
    corridor: {
      ...fixture.corridor,
      landUse: [
        ...fixture.corridor.landUse,
        landBeside(profile, origin, 'landuse', 'commercial', from, to, -LAND_REACH, LAND_REACH),
      ],
      buildings,
    },
  };
}

/**
 * `corridor` with no height mapped on any footprint — #1634's untagged
 * footprints, which most of a downtown's may be.
 */
export function untaggedCorridor(corridor: WorldCorridor): WorldCorridor {
  return {
    ...corridor,
    buildings: corridor.buildings.map((building) => ({ ...building, heightMetres: null })),
  };
}
