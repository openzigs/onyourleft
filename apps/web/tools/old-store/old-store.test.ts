// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **A device as a released version left it opens in this one, with everything
 * kept** (#5171). `<tag>.json` was written by that release's own code (`make.sh`):
 * its raw rows, and what the release itself read from them. Here the rows are put
 * back, today's store opens them, and today's reads must say the same.
 *
 * ⚠️ What it does not show: the rows are IndexedDB's, held by `fake-indexeddb`, so
 * how a phone's WebView stores them on disk is not in it, nor is the app being
 * installed over the old one. The device's own two keys cannot leave the engine
 * that made them, so their rows are restored around new ones.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { verifyRecordSignature } from '@onyourleft/domain';
import {
  deleteActivityStore,
  openActivityStore,
  webCryptoVerifier,
  type ActivityStore,
} from '@onyourleft/store';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { LOCAL_ATHLETE } from '../../src/local-athlete';
import { scriptedAppFiles } from '../../src/testing/app-files';
import { unzip } from '../../src/testing/unzip';
import { exportArchive } from '../../src/transfer/export-archive';

import { readSettings, readStore } from './content';
import { restoreDatabase, toJson, type SavedDatabase } from './rows';
import { memoryStorage } from './storage';

const HERE = dirname(fileURLToPath(import.meta.url));

interface OldDevice {
  readonly release: string;
  readonly database: SavedDatabase;
  readonly localStorage: Readonly<Record<string, string>>;
  readonly read: { readonly store: unknown; readonly settings: unknown };
}

const FILES = readdirSync(HERE).filter((name) => /^v\d.*\.json$/.test(name));

let opened: ActivityStore | undefined;

afterEach(async () => {
  vi.unstubAllGlobals();
  opened?.close();
  opened = undefined;
  await deleteActivityStore('onyourleft');
});

/** Today's app over the rows, by the name it opens on a rider's device. */
async function openToday(database: SavedDatabase): Promise<ActivityStore> {
  await restoreDatabase(database);
  opened = openActivityStore();
  await opened.open();
  return opened;
}

it('has the device of the last release on both stores', () => {
  expect(FILES).toContain('v0.10.0.json');
});

describe.each(FILES)('%s', (file) => {
  const old = JSON.parse(readFileSync(join(HERE, file), 'utf8')) as OldDevice;

  it('was written by the release it names', () => {
    expect(`${old.release}.json`).toBe(file);
  });

  it('opens with every ride, route and the rest as that release read them', async () => {
    const store = await openToday(old.database);
    expect(await toJson(await readStore(store))).toEqual(old.read.store);
  });

  it('keeps every setting outside the database', async () => {
    expect(await toJson(readSettings(memoryStorage(old.localStorage)))).toEqual(old.read.settings);
  });

  it('exports the whole library, with a file for each ride', async () => {
    vi.stubGlobal('document', { visibilityState: 'visible' });
    const store = await openToday(old.database);
    const app = scriptedAppFiles();
    const outcome = await exportArchive({
      store,
      athleteId: LOCAL_ATHLETE,
      format: 'fit',
      openFile: app.saver.openFile,
      signal: new AbortController().signal,
      onReady: () => undefined,
    });
    expect(outcome.kind).toBe('saved');
    const names = unzip(app.saved[0]?.bytes ?? new Uint8Array()).map(({ name }) => name);
    const rides = await store.listActivitySummaries(LOCAL_ATHLETE);
    expect(rides.map((ride) => ride.name)).toContain('Evening intervals');
    expect(names.filter((name) => name.endsWith('.fit'))).toHaveLength(rides.length);
  });

  it('still verifies the ride that release signed', async () => {
    const store = await openToday(old.database);
    const signed = await Promise.all(
      (await store.listActivitySummaries(LOCAL_ATHLETE)).map(async ({ id }) =>
        store.getActivityRecord(LOCAL_ATHLETE, id),
      ),
    );
    const [row, ...more] = signed.filter((each) => each !== undefined);
    expect(more).toEqual([]);
    await expect(verifyRecordSignature(row?.record, webCryptoVerifier)).resolves.toMatchObject({
      status: 'verified',
    });
  });

  // The comparisons above are worth what they notice: with one table's rows, or
  // one setting, gone, what is read must change.
  it.each(old.database.stores.map(({ name }) => name))('notices %s gone', async (gone) => {
    const stores = old.database.stores.map((store) =>
      store.name === gone ? { ...store, rows: [] } : store,
    );
    const store = await openToday({ ...old.database, stores });
    const read = await readStore(store).then(toJson, () => 'refused');
    expect(read).not.toEqual(old.read.store);
  });

  it.each(Object.keys(old.localStorage))('notices %s gone', async (gone) => {
    const kept = Object.entries(old.localStorage).filter(([key]) => key !== gone);
    const read = await Promise.resolve()
      .then(() => readSettings(memoryStorage(Object.fromEntries(kept))))
      .then(toJson, () => 'refused');
    expect(read).not.toEqual(old.read.settings);
  });
});
