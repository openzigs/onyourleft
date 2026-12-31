// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Run by `make.sh` inside a checkout of a release, as a test file because that is
 * what the release's own tools can run. It writes a device with the release's
 * code, closes it, and saves the raw rows and what the release reads from them,
 * beside itself in `device.json`. `make.sh` left the release's tag in `release.txt`.
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { openActivityStore } from '@onyourleft/store';
import { createStoreHarness } from '@onyourleft/store/testing';
import { expect, it } from 'vitest';

import { fillDevice, readSettings, readStore } from './content';
import { saveDatabase, toJson } from './rows';
import { entriesOf, memoryStorage } from './storage';

const HERE = dirname(fileURLToPath(import.meta.url));

it('writes the device', async () => {
  const release = readFileSync(join(HERE, 'release.txt'), 'utf8').trim();

  // The name the app opens, read from the store itself.
  const store = openActivityStore();
  await store.open();
  store.close();
  const [{ name } = { name: undefined }] = await indexedDB.databases();
  if (name === undefined) throw new Error('the app opened no database');

  const harness = createStoreHarness({ databaseName: name });
  const storage = memoryStorage();
  await fillDevice(harness, storage);
  await harness.discard();

  const database = await saveDatabase(name);
  for (const { name: table, rows } of database.stores) {
    expect(rows.length, `nothing was written to ${table}`).toBeGreaterThan(0);
  }
  // Before the settings are read: a read may keep what it worked out.
  const localStorage = entriesOf(storage);
  const reopened = openActivityStore();
  const read = await toJson({ store: await readStore(reopened), settings: readSettings(storage) });
  reopened.close();

  writeFileSync(
    join(HERE, 'device.json'),
    `${JSON.stringify({ release, database, localStorage, read })}\n`,
  );
});
