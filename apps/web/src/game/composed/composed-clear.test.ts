// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * #4645: a composed route's plants are checked against the side roads once for
 * as long as neither has changed, and again when either has. Counted through
 * `sceneFrame`, never timed: `clearOfSideRoads` is wrapped to count the
 * composed plants it is handed, and calls straight through.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { metres, metresPerSecond } from '@onyourleft/domain';

import type * as CrossStreets from '../cross-streets';
import { streetBeside } from '../footprint-fixtures-testing';
import { rideScenerySteps } from '../late-scenery';
import { northRoute } from '../route-fixtures-testing';
import type { ScatterItem } from '../scatter';
import { sceneFrame, type SceneInput } from '../scene';
import { atStartLine } from '../simulation';
import { finished } from '../steps';
import { corridorOrigin } from '../terrain';
import { COMPOSED_STEP_METRES } from './composed-scenery';
import { fixtureComposition, fixtureParkland, fixtureRow } from './fixture-testing';

let checked = 0;

vi.mock('../cross-streets', async (importOriginal) => {
  const actual = await importOriginal<typeof CrossStreets>();
  return {
    ...actual,
    clearOfSideRoads: (...args: Parameters<typeof actual.clearOfSideRoads>) => {
      checked += args[0].filter(({ carried }) => carried !== undefined).length;
      return actual.clearOfSideRoads(...args);
    },
  };
});

const PARK = fixtureParkland();
const STREET = streetBeside(
  PARK.profile,
  PARK.origin,
  [
    [250, 0],
    [250, 80],
    [250, 200],
  ],
  'residential',
);
/** One beside the ride's road that never meets it, which `nearbyStreetsOff` leaves out of a frame. */
const NEARBY = streetBeside(
  PARK.profile,
  PARK.origin,
  [
    [270, 22],
    [310, 22],
    [350, 22],
  ],
  'residential',
);
const SCENERY = finished(
  rideScenerySteps({ ...PARK.corridor, streets: [STREET, NEARBY] }, PARK.profile, {
    facadeKit: false,
    streetNames: false,
  }),
);
const THICK = fixtureComposition({
  plants: [fixtureRow({ every: 3, far: 30, side: 'right' })],
  furniture: [],
});

function frameAt(rider: number, change: Partial<SceneInput> = {}) {
  return sceneFrame({
    profile: PARK.profile,
    origin: PARK.origin,
    state: {
      ...atStartLine(PARK.profile),
      ride: { speed: metresPerSecond(8), distance: metres(rider) },
    },
    scatterItems: 240,
    structureItems: 36,
    worldCorridor: SCENERY.corridor,
    landClass: SCENERY.land,
    mappedBuildings: SCENERY.buildings,
    mappedTown: SCENERY.town,
    composition: THICK,
    ...change,
  });
}

/** How many plants the frame `make` builds has checked. */
function checksOf(make: () => unknown): number {
  checked = 0;
  make();
  return checked;
}

const across = (items: readonly ScatterItem[]) => items.filter(({ z }) => Math.abs(z - 250) < 3);

describe('what a frame checks of a composed route’s plants — #4645', () => {
  beforeEach(() => {
    // Another place, so no test begins on what the last one left.
    frameAt(1_600);
  });

  it('checks each once, and none again until the rider has gone a step', () => {
    expect(checksOf(() => frameAt(200))).toBeGreaterThan(50);
    for (let on = 0.25; on < COMPOSED_STEP_METRES; on += 0.25) {
      expect(
        checksOf(() => frameAt(200 + on)),
        `${String(on)} m on`,
      ).toBe(0);
    }
    expect(checksOf(() => frameAt(200 + COMPOSED_STEP_METRES))).toBeGreaterThan(50);
  });

  it('draws the same plants from the kept answer as from a new one', () => {
    frameAt(200);
    const kept = frameAt(201).scatter;
    frameAt(1_600);
    expect(frameAt(201).scatter).toStrictEqual(kept);
    expect(across(kept)).toHaveLength(0);
  });

  it('checks them again where the side roads in view are others', () => {
    const without = frameAt(200, { nearbyStreetsOff: true });
    const withRoads = frameAt(200);
    expect(withRoads.sideRoads.length).toBeGreaterThan(without.sideRoads.length);
    const places = new Set(withRoads.scatter.map(({ x, z }) => `${String(x)} ${String(z)}`));
    const gone = without.scatter.filter(
      ({ x, z, carried }) => carried !== undefined && !places.has(`${String(x)} ${String(z)}`),
    );
    expect(gone.length).toBeGreaterThan(1);
    for (const { x, z } of gone) {
      expect(Math.abs(Math.abs(x) - 22)).toBeLessThan(15);
      expect(z).toBeGreaterThan(260);
    }
  });

  it('checks them again where the pavements in view are others', () => {
    // A village of the app's own, on a road with no map and a file that covers none of it.
    const profile = northRoute(6_000, () => 10);
    const unmapped = (rider: number, change: Partial<SceneInput> = {}) =>
      frameAt(rider, {
        profile,
        origin: corridorOrigin(profile),
        worldCorridor: undefined,
        landClass: undefined,
        mappedBuildings: undefined,
        mappedTown: undefined,
        composition: ALONG,
        state: {
          ...atStartLine(profile),
          ride: { speed: metresPerSecond(8), distance: metres(rider) },
        },
        ...change,
      });
    const rider = Array.from({ length: 28 }, (_, at) => at * 200).find(
      (at) => unmapped(at).streets.length > 0,
    );
    if (rider === undefined) throw new Error('no village on the road');
    unmapped(rider, { walkedGroundOff: true });
    expect(checksOf(() => unmapped(rider))).toBeGreaterThan(0);
    expect(checksOf(() => unmapped(rider))).toBe(0);
  });
});

const ALONG = fixtureComposition({
  lengthMetres: 6_000,
  covers: [],
  plants: [fixtureRow({ to: 6_000 })],
  furniture: [],
});
