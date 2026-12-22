// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **The rides #4631's census is taken over** — every one a synthetic fixture
 * (ADR 0064 D-6.4: a test that draws a ride uses one, never a shipped preset
 * or a built-in circuit's file), each named for what it has that a tree could
 * stand on.
 *
 * A **`-testing.ts`**: test support, which `check-wiring.mjs` §`isTestSupport`
 * reads by the suffix. Nothing that ships imports it.
 */

import type { RouteProfile } from '@onyourleft/domain';
import type { PathFeature } from '@onyourleft/map-features';

import { footprintPlans, mappedTown } from './footprint-buildings';
import {
  cityStreetscapeFixture,
  footwaysFixture,
  houseStreetFixture,
  kerbsideFixture,
  mixedTownFixture,
  neighbourhoodFixture,
  parksFixture,
  railFixture,
  streetSuburbFixture,
} from './footprint-fixtures-testing';
import { landClassMask } from './land-class';
import { mappedBuildingsOf } from './mapped-buildings';
import { fixtureClimbFile, fixtureLoopFile } from './presets/fixture-testing';
import { parsePresetFile } from './presets/preset-file';
import { presetCards } from './presets/presets';
import {
  circuitRoute,
  crossingRoute,
  hairpinRoute,
  lollipopRoute,
  northRoute,
  outAndBackRoute,
  plannerRoute,
  windingRoute,
} from './route-fixtures-testing';
import { corridorOrigin, drawnRoadFrame, type CorridorOrigin } from './terrain';
import type { CensusInput, SurfaceName, TreeSource } from './trees-on-surfaces-testing';
import { urbanClassMap } from './urban-class';
import type { WorldCorridor } from './world-data/corridor';

/** A ride over a route alone: the procedural world, with its villages. */
function route(profile: RouteProfile): CensusInput {
  return { profile, origin: corridorOrigin(profile) };
}

/** A ride through a town fixture's map data, planned as a ride's start plans it. */
function town(fixture: {
  readonly profile: RouteProfile;
  readonly origin: CorridorOrigin;
  readonly corridor: WorldCorridor;
}): CensusInput {
  const { profile, origin, corridor } = fixture;
  const land = landClassMask(corridor);
  const urban = urbanClassMap(corridor, land, profile);
  const { plans } = footprintPlans(corridor, land, profile, origin, undefined, urban);
  return {
    profile,
    origin,
    worldCorridor: corridor,
    landClass: land,
    mappedBuildings: mappedBuildingsOf(plans),
    mappedTown: mappedTown(corridor, plans, urban),
    parkedCars: true,
  };
}

/** A synthetic preset file's whole route, read as the chooser reads a shipped one. */
function preset(file: unknown): CensusInput {
  const [whole] = presetCards(parsePresetFile(file));
  if (whole === undefined) throw new Error('the fixture preset has no card');
  return route(whole.route.profile);
}

/**
 * A country road with farm tracks and bridleways leaving it, four of them,
 * 120 m long each: the unpaved ways `cross-streets.ts` §`mappedTracks` draws
 * (#2695), which no town fixture has.
 */
function farmTracks(): CensusInput {
  const profile = northRoute(3_000, () => 40);
  const origin = corridorOrigin(profile);
  const leaving = (along: number, kindDetail: string, side: 1 | -1): PathFeature => {
    const here = drawnRoadFrame(profile, origin, along);
    if (here === undefined) throw new Error('the fixture road is shorter than its tracks');
    return {
      kind: 'path',
      kindDetail,
      line: Float32Array.from([
        here.x,
        here.z,
        here.x + here.normalX * side * 120,
        here.z + here.normalZ * side * 120,
      ]),
    };
  };
  const corridor: WorldCorridor = {
    routeId: 'trees-on-surfaces-farm-tracks',
    origin,
    covered: () => true,
    coveredBoxes: [],
    landUse: [],
    buildings: [],
    paths: [
      leaving(700, 'track', 1),
      leaving(1_300, 'bridleway', -1),
      leaving(1_900, 'track', -1),
      leaving(2_500, 'bridleway', 1),
    ],
    streets: [],
  };
  return { profile, origin, worldCorridor: corridor };
}

/** One ride of the census. */
export interface CensusRide {
  readonly name: string;
  /** The ride, built when asked: a fixture is a few thousand features. */
  readonly input: () => CensusInput;
  /** Where it is ridden from, in metres: the start, unless given. */
  readonly from?: number;
  /** How far it is ridden, in metres: the whole route, unless given. */
  readonly to?: number;
  /** The sources that must have placed a tree on it, or the ride shows nothing of them. */
  readonly sources: readonly TreeSource[];
  /** The surfaces its frames must draw, or nothing was measured against them. */
  readonly surfaces: readonly SurfaceName[];
}

const TOWN_SOURCES = ['scatter.ts', 'town-trees.ts', 'lot-gardens.ts'] as const;
const VILLAGE_SOURCES = ['scatter.ts', 'street-trees.ts'] as const;
const VILLAGE_SURFACES = ['ridden road', 'pavement', 'door path', 'village crossroads'] as const;

/**
 * Every ride of the census. ⚠️ What each must show is MEASURED, not hoped
 * for: `trees-on-surfaces.test.ts` fails a ride that stops showing a source
 * or drawing a surface it is listed for, and fails this list if a source or
 * a surface is on none of them.
 */
export const CENSUS_RIDES: readonly CensusRide[] = [
  {
    // The one #4631 was found on: sidewalks 6 m out both sides, a cycleway, a park's paths.
    name: 'a suburb with a sidewalk each side, a cycleway and a park’s paths',
    input: () => town(footwaysFixture()),
    from: 500,
    to: 2_300,
    sources: TOWN_SOURCES,
    surfaces: ['ridden road', 'footway', 'cycleway', 'park-path', 'steps', 'crossing', 'driveway'],
  },
  {
    name: 'a mixed town',
    input: () => town(mixedTownFixture()),
    sources: TOWN_SOURCES,
    surfaces: ['ridden road', 'driveway', 'shop apron'],
  },
  {
    name: 'a neighbourhood of streets',
    input: () => town(neighbourhoodFixture()),
    from: 700,
    to: 2_100,
    sources: TOWN_SOURCES,
    surfaces: ['ridden road', 'junction arm', 'nearby street or way out', 'driveway'],
  },
  {
    name: 'a city street',
    input: () => town(cityStreetscapeFixture()),
    sources: VILLAGE_SOURCES,
    surfaces: ['ridden road', 'pavement'],
  },
  {
    name: 'a town with a railway',
    input: () => town(railFixture()),
    sources: ['scatter.ts', 'lot-gardens.ts'],
    surfaces: ['ridden road', 'railway track'],
  },
  {
    name: 'a town with parks',
    input: () => town(parksFixture()),
    sources: ['scatter.ts'],
    surfaces: ['ridden road'],
  },
  {
    name: 'a kerbside street of shops',
    input: () => town(kerbsideFixture()),
    sources: TOWN_SOURCES,
    surfaces: ['ridden road', 'shop apron'],
  },
  {
    name: 'a suburb of side streets',
    input: () => town(streetSuburbFixture()),
    from: 600,
    to: 2_500,
    sources: ['scatter.ts', 'lot-gardens.ts'],
    surfaces: ['ridden road', 'junction arm', 'nearby street or way out'],
  },
  {
    name: 'a street of houses with driveways',
    input: () => town(houseStreetFixture()),
    sources: TOWN_SOURCES,
    surfaces: ['ridden road', 'driveway'],
  },
  {
    name: 'a country road with farm tracks and bridleways',
    input: farmTracks,
    sources: ['scatter.ts'],
    surfaces: ['ridden road', 'unpaved track'],
  },
  {
    // Both passes of the road, and a village on it.
    name: 'an out-and-back',
    input: () => route(outAndBackRoute()),
    sources: VILLAGE_SOURCES,
    surfaces: VILLAGE_SURFACES,
  },
  {
    // A stem ridden both ways and a loop.
    name: 'a lollipop',
    input: () => route(lollipopRoute()),
    sources: VILLAGE_SOURCES,
    surfaces: VILLAGE_SURFACES,
  },
  {
    name: 'a circuit, lapped',
    input: () => route(circuitRoute(120)),
    sources: ['scatter.ts'],
    surfaces: ['ridden road'],
  },
  {
    name: 'a hairpin, its legs 30 m apart',
    input: () => route(hairpinRoute(15)),
    sources: ['scatter.ts'],
    surfaces: ['ridden road'],
  },
  {
    name: 'a road that crosses itself',
    input: () => route(crossingRoute()),
    sources: ['scatter.ts'],
    surfaces: ['ridden road'],
  },
  {
    name: 'a planned route',
    input: () => route(plannerRoute()),
    sources: VILLAGE_SOURCES,
    surfaces: VILLAGE_SURFACES,
  },
  {
    name: 'a winding road',
    input: () => route(windingRoute(2_000)),
    sources: VILLAGE_SOURCES,
    surfaces: VILLAGE_SURFACES,
  },
  {
    name: 'the fixture preset’s climb',
    input: () => preset(fixtureClimbFile()),
    sources: ['scatter.ts'],
    surfaces: ['ridden road'],
  },
  {
    name: 'the fixture preset’s loop',
    input: () => preset(fixtureLoopFile()),
    sources: VILLAGE_SOURCES,
    surfaces: VILLAGE_SURFACES,
  },
];
