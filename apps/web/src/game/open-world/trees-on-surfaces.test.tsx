// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * **No tree or shrub of an open-world ride stands on anything walked, ridden
 * or driven on** — #4631, the open world's half of
 * `../trees-on-surfaces.test.ts`, whose header says what is counted and how.
 *
 * An open-world ride is not a route handed to `sceneFrame`: its road is
 * rolled out ahead of the rider, its streets and buildings are read block by
 * block, and its scene inputs are the game screen's own. So this rides the
 * REAL game screen over the product's own session, area reader, street graph
 * and rolling route (`offered-ways-testing.ts`), on fixture streets and
 * fixture houses (`fixture-testing.ts`: lines and squares written there, no
 * map data), and counts the trees of **the frames the renderer was handed**
 * against the surfaces those same frames draw.
 *
 * The town is `fixture-testing.ts` §`OPEN_WORLD_AWKWARD_STREETS` — a fork, a
 * street on a bridge, a split street and a crossroads, so side streets,
 * junction mouths, nearby streets and ways out are all in view — with a house
 * each side of Main street, so there is mapped ground too. It is ridden twice,
 * each once, in a `beforeAll`: as the product draws it, and with #4631's rule
 * left off (`SceneInput.walkedGroundOff`), which is the count to compare with.
 *
 * ⚠️ **What this ride cannot show.** An open-world corridor carries streets
 * and footprints and NO mapped footway (the ride's last scene input is read
 * below to hold that), and this fixture has no land cover, so no verge or
 * garden tree is planted: every tree here is `scatter.ts`'s. The planted
 * sources and the footways are `../trees-on-surfaces.test.ts`' town fixtures,
 * through the same `scene.ts` §`scenery` an open-world frame is built by.
 */

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import type { SceneInput } from '../scene';
import { lowBranchesOver } from '../tree-reach-testing';
import {
  bySource,
  censusAdd,
  emptyCensus,
  onSurfaces,
  SURFACE_NAMES,
  totalOn,
  TREE_SOURCES,
  type Census,
  type SurfaceName,
} from '../trees-on-surfaces-testing';
import { TRUNK_CLEAR_METRES } from '../walked-ground';
import {
  AWKWARD_BRIDGE_COLUMN,
  AWKWARD_CROSSROADS_COLUMN,
  AWKWARD_FORK_COLUMN,
  AWKWARD_SPLIT_COLUMN,
  MAIN_STREET_ROW,
  OPEN_WORLD_AWKWARD_STREETS,
  START_COLUMN,
  START_ROW,
  type FixtureHouse,
} from './fixture-testing';
import { sceneInputs, startOfferedWaysRide } from './offered-ways-testing';

/** Whether the ride under way leaves #4631's rule off: the control. */
const control = { on: false };

vi.mock('../scene', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../scene')>();
  return {
    ...actual,
    sceneFrame: (input: SceneInput) => {
      const handed = control.on ? { ...input, walkedGroundOff: true } : input;
      sceneInputs.push(handed);
      return actual.sceneFrame(handed);
    },
  };
});

/** The columns the town's streets leave Main street at. */
const STREET_COLUMNS = [
  AWKWARD_FORK_COLUMN,
  AWKWARD_BRIDGE_COLUMN,
  AWKWARD_SPLIT_COLUMN,
  AWKWARD_CROSSROADS_COLUMN,
];

/**
 * A house each side of Main street every 100 m from the start pin: 10 m
 * square and 20 m back from the street, as `fixture-testing.ts`
 * §`OPEN_WORLD_NEW_AREA_HOUSES` stands them, and none within 35 m of a street
 * that leaves Main street.
 */
const HOUSES: readonly FixtureHouse[] = Array.from(
  { length: 9 },
  (_, index) => START_COLUMN + 215 + index * 430,
)
  .filter((column) => STREET_COLUMNS.every((street) => Math.abs(column - street) > 150))
  .flatMap((column) => {
    const west = column - 22;
    return [
      [west, MAIN_STREET_ROW - 130, west + 44, MAIN_STREET_ROW - 86],
      [west, MAIN_STREET_ROW + 86, west + 44, MAIN_STREET_ROW + 130],
    ] as const;
  });

/** How far the town is ridden, in metres: past its fork, its bridge and its split street. */
const RIDDEN_METRES = 800;

/** How far apart the frames are, in milliseconds of ride: 4 s, some 40 m — scenery is in view for 400 m. */
const FRAME_MS = 4_000;

/** What a ride of the town was found to draw. */
interface Ridden {
  readonly census: Census;
  /** The last input the scene was handed. */
  readonly input: SceneInput;
}

/** The town ridden once, and every frame's trees. */
async function ridden(off: boolean): Promise<Ridden> {
  control.on = off;
  const ride = await startOfferedWaysRide(
    OPEN_WORLD_AWKWARD_STREETS,
    START_COLUMN,
    START_ROW,
    0,
    HOUSES,
  );
  try {
    await ride.rideTo(RIDDEN_METRES, FRAME_MS);
    const census = emptyCensus();
    for (const { frame, input } of ride.frames) censusAdd(census, frame, input);
    return { census, input: sceneInputs[sceneInputs.length - 1] as SceneInput };
  } finally {
    ride.end();
    control.on = false;
  }
}

let drawn: Ridden;
let ruleOff: Ridden;

// A hook a ride: each is its own couple of seconds.
beforeAll(async () => {
  drawn = await ridden(false);
});

beforeAll(async () => {
  ruleOff = await ridden(true);
});

afterAll(() => {
  vi.unstubAllGlobals();
});

/** The surfaces some tree of `census` stood within the census's reach of. */
function surfacesMet(census: Census): ReadonlySet<SurfaceName> {
  const met = new Set<SurfaceName>();
  for (const tree of census.trees.values())
    for (const surface of tree.nearest.keys()) met.add(surface);
  return met;
}

describe('an open-world ride through a town of awkward streets and houses — #4631', () => {
  it('stands no tree or shrub of any source on a surface, or within a trunk’s clearance of one', () => {
    const on = onSurfaces(drawn.census, TRUNK_CLEAR_METRES);
    for (const source of TREE_SOURCES) {
      for (const surface of SURFACE_NAMES) {
        expect(on[source][surface], `${source} on ${surface}`).toBe(0);
      }
    }
    expect(totalOn(on)).toBe(0);
  });

  it('counted a town’s worth of trees beside the road and its streets, none of them nobody’s', () => {
    const { census, input } = drawn;
    expect(census.frames).toBeGreaterThan(15);
    expect(census.trees.size).toBeGreaterThan(400);
    expect(bySource(census).unknown).toBe(0);
    // The houses were read and planned, so the buildings' clearances had ground to keep.
    expect(input.mappedBuildings?.plans.length ?? 0).toBeGreaterThan(4);
    // And trees stood near enough each of these to be measured against it.
    const met = surfacesMet(census);
    for (const surface of ['ridden road', 'junction arm', 'nearby street or way out'] as const) {
      expect(met.has(surface), surface).toBe(true);
    }
  });

  it('is handed no mapped footway, and plants nothing: every tree is the scatter’s', () => {
    // The header's "what this ride cannot show", held: were either to change,
    // this ride would be measuring more than its name says, and should say so.
    expect(drawn.input.worldCorridor?.paths).toHaveLength(0);
    const sources = bySource(drawn.census);
    expect(sources['scatter.ts']).toBe(drawn.census.trees.size);
  });

  it('had none on a surface with the rule left off either, and loses no tree to the rule', () => {
    // Measured, and held so a change that puts one there is seen: the side
    // roads' and the buildings' clearances already held every open-world tree.
    expect(totalOn(onSurfaces(ruleOff.census, TRUNK_CLEAR_METRES))).toBe(0);
    expect(drawn.census.trees.size).toBeLessThanOrEqual(ruleOff.census.trees.size);
    expect(drawn.census.trees.size).toBeGreaterThanOrEqual(ruleOff.census.trees.size * 0.99);
  });

  it('has no foliage at head height over the ridden road, in either world', () => {
    for (const world of ['stylised', 'realistic'] as const) {
      expect(lowBranchesOver(drawn.census, world).get('ridden road'), world).toBeUndefined();
    }
  });
});
