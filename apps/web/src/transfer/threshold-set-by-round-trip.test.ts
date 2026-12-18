// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * How and when the threshold power was set (#3689) through the product's
 * account export, the Files screen's erase, and back.
 *
 * ⚠️ **There is no account-manifest importer in this client**, as
 * `calorie-inputs-round-trip.test.ts` says: the manifest's athlete fields are
 * read back by nobody. So "import" here is what that test does: the field out
 * of the exported manifest through the store's public write. What this proves
 * is that the export carries it in a form that write takes back unchanged,
 * read on a fresh connection.
 */

import { unixSeconds, watts } from '@onyourleft/domain';
import { athleteId, parseThresholdPowerSetBy } from '@onyourleft/store';
import {
  ATHLETE_A,
  createStoreHarness,
  seedAthletes,
  type StoreHarness,
} from '@onyourleft/store/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { eraseDevice } from './erase-device';
import { MANIFEST_FILE_NAME, exportEverything } from './export-everything';
import type { DownloadableFile } from './store-port';

let harness: StoreHarness;

beforeEach(() => {
  harness = createStoreHarness();
});

afterEach(async () => {
  await harness.destroy();
});

const SET_BY = { how: 'twenty-minute-test', at: unixSeconds(1_796_299_200) } as const;

describe('how the threshold was set survives export → erase → import (#3689)', () => {
  it('is in the manifest as stored, and the store’s write takes it back unchanged', async () => {
    await seedAthletes(harness);
    await harness.write(async (store) =>
      store.setAthleteThresholds(ATHLETE_A, { thresholdPower: watts(247), setBy: SET_BY }),
    );

    const files: DownloadableFile[] = [];
    await harness.read(async (store) =>
      exportEverything({
        store,
        athleteId: ATHLETE_A,
        format: 'fit',
        onFile: (file) => {
          files.push(file);
        },
      }),
    );
    const manifestFile = files.find((file) => file.fileName === MANIFEST_FILE_NAME);
    const manifest = JSON.parse(new TextDecoder().decode(manifestFile?.bytes)) as {
      athlete: {
        id: string;
        displayName: string;
        createdAt: number;
        thresholdPower?: number;
        thresholdPowerSetBy?: unknown;
      };
    };
    expect(manifest.athlete.thresholdPowerSetBy).toStrictEqual({
      how: 'twenty-minute-test',
      at: 1_796_299_200,
    });

    await harness.write(async (store) =>
      eraseDevice(store, ATHLETE_A, {
        athlete: {
          id: ATHLETE_A,
          displayName: manifest.athlete.displayName,
          createdAt: unixSeconds(manifest.athlete.createdAt),
        },
      }),
    );
    expect(
      (await harness.read(async (store) => store.getAthlete(ATHLETE_A)))?.thresholdPowerSetBy,
    ).toBeUndefined();

    await harness.write(async (store) =>
      store.setAthleteThresholds(athleteId(manifest.athlete.id), {
        thresholdPower: watts(manifest.athlete.thresholdPower ?? 0),
        setBy: parseThresholdPowerSetBy(manifest.athlete.thresholdPowerSetBy),
      }),
    );
    const back = await harness.read(async (store) => store.getAthlete(ATHLETE_A));
    expect(back?.thresholdPower).toBe(247);
    expect(back?.thresholdPowerSetBy).toStrictEqual(SET_BY);
  });
});
