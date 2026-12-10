// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **The tripwire's prune runs at most once a minute, not per request**
 * (#3950, the Fable 5.2 review of #3947). Every `v: 2` request records its
 * device key; the prune that forgets keys nobody holds live is a write
 * transaction on the instance's one synchronous thread, so `createSealed`
 * asks the store for it only once every
 * {@link HYBRID_DEVICE_PRUNE_PERIOD_SECONDS}.
 *
 * Counted twice: by what `createSealed` asks of the store, and by the
 * statements a real store then runs.
 */

import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { openSqlStore } from '../store/open-sql-store.ts';
import type { SqlStore } from '../store/sql-store.ts';
import {
  createSealed,
  HYBRID_DEVICE_PRUNE_PERIOD_SECONDS,
  HYBRID_DEVICE_UNHELD_KEPT_SECONDS,
  type SealedOptions,
} from './sealed.ts';

const T0 = 1_790_000_000;

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

/** A store that only records what it was asked to prune. */
function askedStore(asked: (number | undefined)[]): SealedOptions['store'] {
  const unused = () => Promise.reject(new Error('not used here'));
  return {
    recordHybridDevice: (_deviceKey, _at, forgetUnheldBefore, prune = true) => {
      asked.push(prune ? forgetUnheldBefore : undefined);
      return Promise.resolve();
    },
    recordSealedRequest: unused,
    touchDeviceKey: unused,
    sealedHybridBefore: unused,
  };
}

describe('the tripwire’s prune — #3950', () => {
  it('is asked for by the first record, then at most once a minute, never per request', async () => {
    const asked: (number | undefined)[] = [];
    let ms = T0 * 1000;
    const sealed = createSealed({ store: askedStore(asked), now: () => ms });

    // A request every half second for a minute less a second: one prune.
    for (let request = 0; request < 2 * (HYBRID_DEVICE_PRUNE_PERIOD_SECONDS - 1); request += 1) {
      await sealed.recordHybridDevice(`key-${String(request)}`);
      ms += 500;
    }
    expect(asked.filter((cut) => cut !== undefined)).toEqual([
      T0 - HYBRID_DEVICE_UNHELD_KEPT_SECONDS,
    ]);
    expect(asked).toHaveLength(2 * (HYBRID_DEVICE_PRUNE_PERIOD_SECONDS - 1));

    // A minute after the first: the next one prunes again, with its own cut-off.
    ms = (T0 + HYBRID_DEVICE_PRUNE_PERIOD_SECONDS) * 1000;
    await sealed.recordHybridDevice('a-minute-later');
    expect(asked.at(-1)).toBe(
      T0 + HYBRID_DEVICE_PRUNE_PERIOD_SECONDS - HYBRID_DEVICE_UNHELD_KEPT_SECONDS,
    );
    await sealed.recordHybridDevice('right-after');
    expect(asked.at(-1)).toBeUndefined();

    // A clock set back does not wait for it to catch up.
    ms = (T0 - 3_600) * 1000;
    await sealed.recordHybridDevice('clock-set-back');
    expect(asked.at(-1)).toBe(T0 - 3_600 - HYBRID_DEVICE_UNHELD_KEPT_SECONDS);
  });

  it('runs one DELETE on a real store for a minute of v: 2 records, and records every key', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'oyl-instance-tripwire-'));
    directories.push(directory);
    const statements: string[] = [];
    const store: SqlStore = await openSqlStore(join(directory, 'instance.sqlite'), {
      onQuery: (sql) => statements.push(sql),
    });
    try {
      let ms = T0 * 1000;
      const sealed = createSealed({ store, now: () => ms });
      const keys = Array.from({ length: 30 }, (_, at) => `throwaway-${String(at)}`);
      statements.length = 0;
      for (const key of [...keys, ...keys]) {
        await sealed.recordHybridDevice(key);
        ms += 900;
      }
      const deletes = statements.filter((sql) =>
        /^\s*delete from "sealed_hybrid_device"/i.test(sql),
      );
      expect(deletes).toHaveLength(1);
      expect(
        statements.filter((sql) => /^\s*insert into "sealed_hybrid_device"/i.test(sql)),
      ).toHaveLength(keys.length);
      expect(await Promise.all(keys.map((key) => store.sealedHybridBefore(key)))).toEqual(
        keys.map(() => true),
      );
    } finally {
      await store.close();
    }
  });
  it('does not forget an unheld key that sealed v: 2 again between prunes, past its day (#3953)', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'oyl-instance-tripwire-'));
    directories.push(directory);
    const store: SqlStore = await openSqlStore(join(directory, 'instance.sqlite'));
    try {
      const day = HYBRID_DEVICE_UNHELD_KEPT_SECONDS;
      let ms = T0 * 1000;
      const sealed = createSealed({ store, now: () => ms });
      await sealed.recordHybridDevice('unheld');
      ms = (T0 + day - 30) * 1000;
      await sealed.recordHybridDevice('another'); // prunes; `unheld` is inside its day
      ms = (T0 + day + 10) * 1000;
      await sealed.recordHybridDevice('unheld'); // no prune due, but past its day
      ms = (T0 + day + 31) * 1000;
      await sealed.recordHybridDevice('another'); // prunes again
      expect(await store.sealedHybridBefore('unheld')).toBe(true);
    } finally {
      await store.close();
    }
  });
});
