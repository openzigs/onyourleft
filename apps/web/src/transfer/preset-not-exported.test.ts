// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **A ride on a built-in preset saves as an activity, and nothing about the
 * preset leaves in *export everything*** — #4335, ADR 0112 D-8.2 and D-8.3.
 *
 * What a ride on a preset writes is what a ride on the rider's own route
 * writes: the recording saved as an activity by the ride controller, which is
 * handed no route at all (`recording/finish.ts`), so neither ride's activity
 * carries a route link; and, with the realistic world chosen, the corridor
 * read round the line, kept under the preset's `preset:` key
 * (`world-data/corridor-port.ts` §`corridorKey`). This writes both, as the
 * game would, and reads the account back through the store and through the
 * Files screen's own `exportEverything`:
 *
 * - the ride is there, an activity like any other;
 * - **no `RouteRecord`** was written for the preset (D-8.3);
 * - no exported file holds the preset's key, its name, its corridor's table
 *   or its corridor's fields (`world-corridor-not-exported.test.ts` holds the
 *   corridor's features themselves for every corridor).
 *
 * The preset is the synthetic fixture (D-6.4), never a shipped file.
 */

import {
  ATHLETE_A,
  createStoreHarness,
  resetFixtureIds,
  rideFor,
  seedAthletes,
  streamSetFor,
  worldCorridorFor,
} from '@onyourleft/store/testing';
import { PRESET_ROUTE_PREFIX, TABLE } from '@onyourleft/store';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { fixtureClimbFile } from '../game/presets/fixture-testing';
import { parsePresetFile } from '../game/presets/preset-file';
import { presetCards } from '../game/presets/presets';
import { exportEverything } from './export-everything';
import type { DownloadableFile } from './store-port';

let harness: ReturnType<typeof createStoreHarness>;

beforeEach(() => {
  resetFixtureIds();
  harness = createStoreHarness();
});

afterEach(async () => {
  await harness.destroy();
});

const [WHOLE, SEGMENT] = presetCards(parsePresetFile(fixtureClimbFile(), 'fixture-climb'));

/** Every marker of the preset found in `files`, named so a failure says which. */
function tracesOf(files: readonly DownloadableFile[], markers: readonly string[]): string[] {
  const found: string[] = [];
  for (const file of files) {
    const text = new TextDecoder('latin1').decode(file.bytes);
    for (const marker of markers) {
      if (text.includes(marker)) found.push(`${file.fileName}: ${marker}`);
    }
  }
  return found;
}

describe('a ride on a preset, read back through the store and the export — #4335', () => {
  it.each(['fit', 'gpx', 'tcx'] as const)(
    'saves as an activity, writes no route record, and puts nothing of the preset in a %s export',
    async (format) => {
      if (WHOLE === undefined || SEGMENT === undefined) throw new Error('no fixture cards');
      await seedAthletes(harness);
      const ride = rideFor(ATHLETE_A, { hasPosition: true });
      const corridors = await Promise.all(
        [WHOLE, SEGMENT].map((card) =>
          worldCorridorFor(ATHLETE_A, card.route.id as Parameters<typeof worldCorridorFor>[1]),
        ),
      );
      await harness.write(async (store) => {
        await store.putActivity(ride);
        await store.putStreamSet(streamSetFor(ride, { sampleCount: 60 }));
        for (const corridor of corridors) await store.putWorldCorridor(corridor);
      });

      const files: DownloadableFile[] = [];
      const { report, activities, routes, corridor } = await harness.read(async (store) => ({
        activities: await store.listActivitySummaries(ATHLETE_A),
        routes: await store.listRoutes(ATHLETE_A),
        // The corridor is there to be found: the export runs over an account that holds one.
        corridor: await store.getWorldCorridor(ATHLETE_A, corridors[0]?.routeId as never),
        report: await exportEverything({
          store,
          athleteId: ATHLETE_A,
          format,
          onFile: (file) => {
            files.push(file);
          },
        }),
      }));

      // An activity like any other ride's.
      expect(activities.map((each) => each.id)).toStrictEqual([ride.id]);
      expect(report.exported).toBe(1);
      expect(files.length).toBeGreaterThan(0);
      // D-8.3: the preset is not saved as a route.
      expect(routes).toStrictEqual([]);
      expect(corridor?.routeId).toBe(WHOLE.route.id);
      // ...and nothing of it is in the export.
      expect(
        tracesOf(files, [
          PRESET_ROUTE_PREFIX,
          WHOLE.route.name,
          SEGMENT.route.name,
          TABLE.worldCorridors,
          ...corridors.map((each) => each.routeDigest),
        ]),
      ).toStrictEqual([]);
    },
  );

  it('would find one, so the scan can go red', () => {
    const planted: DownloadableFile = {
      fileName: 'manifest.json',
      mediaType: 'application/json',
      bytes: new TextEncoder().encode(JSON.stringify({ route: WHOLE?.route.id })),
    };
    expect(tracesOf([planted], [PRESET_ROUTE_PREFIX])).toStrictEqual([
      `manifest.json: ${PRESET_ROUTE_PREFIX}`,
    ]);
  });
});
