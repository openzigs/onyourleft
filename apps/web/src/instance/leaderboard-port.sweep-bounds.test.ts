// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * How many withdrawals one zone sweep makes (#4471), counted at the port's own
 * calls rather than through a sealed instance (#4614).
 *
 * Each case makes a hundred or two hundred calls. Sealed end to end, as
 * `leaderboard-port.test.ts` makes them, one call is a long chain of WebCrypto
 * jobs and a write to the instance's replay record: on a loaded runner two
 * hundred of them ran past Vitest's five seconds. What is under test here is only the
 * port's count, so the sealed session is replaced and everything else — the
 * port, its bounds, the store the zones are read from — is the real one. That
 * a withdrawal reaches the instance, sealed, and takes the ride off is held by
 * `leaderboard-port.test.ts`, "swept on the next sync".
 */

import {
  createSegment,
  geographicPosition,
  metres,
  publishedDefinitionOf,
  publishedSegmentId,
  unixSeconds,
  type DegreesLatitude,
  type DegreesLongitude,
} from '@onyourleft/domain';
import { privacyZoneId, webCryptoSha256 } from '@onyourleft/store';
import {
  createStoreHarness,
  type PersistentStore,
  type StoreHarness,
} from '@onyourleft/store/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ensureLocalAthlete, LOCAL_ATHLETE } from '../local-athlete';
import type { SealedInstance } from './instance-transport';
import {
  createLeaderboardPort,
  MAXIMUM_LISTED_RIDES,
  MAXIMUM_SWEEP_WITHDRAWAL_CALLS,
} from './leaderboard-port';
import { LOADED_LOCALLY } from './testing';

const instance = vi.hoisted(() => ({ call: undefined as SealedInstance['call'] | undefined }));

vi.mock('./instance-port', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./instance-port')>()),
  heldSealedSession: () => () =>
    Promise.resolve({ kind: 'open', token: 'a-session', sealed: { call: instance.call } }),
}));

const NOW = unixSeconds(1_790_000_000);

let harness: StoreHarness | undefined;

afterEach(async () => {
  instance.call = undefined;
  await harness?.destroy();
  harness = undefined;
});

/**
 * A port on a device with a zone on another rider's segment, and an instance
 * whose efforts list names `count` of the rider's rides there; each withdrawal
 * is taken or refused by `takes`, given how many came before it.
 */
async function manyListed(count: number, takes: (before: number) => boolean) {
  const geometry = Array.from({ length: 6 }, (_, index) =>
    geographicPosition((10 + index * 0.001) as DegreesLatitude, 20 as DegreesLongitude),
  );
  const definition = publishedDefinitionOf(
    createSegment({
      id: 'annas-climb',
      createdBy: 'anna',
      name: 'Anna’s climb',
      sport: 'ride',
      geometry,
      elevationSource: 'none',
      visibility: 'public',
      createdAt: NOW,
    }),
  );
  const segmentId = await publishedSegmentId(definition, webCryptoSha256);
  const files = Array.from({ length: count }, (_, index) => index.toString(16).padStart(64, '0'));

  let open: PersistentStore | undefined;
  harness = createStoreHarness();
  await harness.write(async (store) => {
    open = store;
    await ensureLocalAthlete(store, NOW);
    await store.putPrivacyZone({
      id: privacyZoneId('zone'),
      athleteId: LOCAL_ATHLETE,
      centre: geometry[3]!,
      radius: metres(200),
      label: 'Zone',
      createdAt: NOW,
    });
  });

  let before = 0;
  const withdrawals = vi.fn<(path: string, body: unknown) => boolean>(() =>
    takes((before += 1) - 1),
  );
  const answers: Readonly<Record<string, unknown>> = {
    'GET /v1/segments': { items: [], next: null },
    'GET /v1/segment-efforts': {
      items: files.map((content) => ({
        segmentId,
        content,
        startedAt: 1,
        elapsedSeconds: 95,
        visibility: 'public',
      })),
    },
    [`GET /v1/segments/${segmentId}`]: { definition, yours: false },
  };
  instance.call = (method, path, options) => {
    const body = answers[`${method} ${path}`];
    if (body !== undefined) return Promise.resolve({ status: 200, body, sealed: true });
    // Everything else the sweep sends is a withdrawal: the cases say of what.
    return Promise.resolve(
      withdrawals(`${method} ${path}`, options?.body)
        ? { status: 200, body: { efforts: 0 }, sealed: true }
        : { status: 404, body: { error: { code: 'not_found' } }, sealed: true },
    );
  };

  const boards = createLeaderboardPort({
    storage: {
      getItem: () => null,
      setItem: () => undefined,
      removeItem: () => undefined,
      length: 0,
      key: () => null,
    },
    loadedFrom: LOADED_LOCALLY,
    signingKey: () => Promise.reject(new Error('nothing is sealed here')),
    send: () => Promise.reject(new Error('nothing is sent here')),
    store: () => open!,
    athleteId: LOCAL_ATHLETE,
  });
  /** The withdrawals of the first `made` rides listed, in order: what the calls must have been. */
  const firstOf = (made: number) =>
    files
      .slice(0, made)
      .map((file) => [`POST /v1/segments/${segmentId}/efforts/${file}`, { efforts: [] }]);
  return { boards, withdrawals, firstOf };
}

describe('how many withdrawals one zone sweep makes (#4471, ADR 0004 C)', () => {
  it('takes off at most a hundred rides in one sweep, and counts the rest as not done', async () => {
    const { boards, withdrawals, firstOf } = await manyListed(MAXIMUM_LISTED_RIDES + 1, () => true);

    expect(await boards.sweepZones()).toEqual({
      withdrawnSegments: 0,
      withdrawnRides: MAXIMUM_LISTED_RIDES,
      failed: 1,
    });
    expect(withdrawals.mock.calls).toEqual(firstOf(MAXIMUM_LISTED_RIDES));
  });

  it('counts only withdrawals taken against the hundred: rides past a run of refused ones are still tried', async () => {
    const { boards, withdrawals, firstOf } = await manyListed(
      MAXIMUM_LISTED_RIDES + 1,
      (before) => before >= MAXIMUM_LISTED_RIDES,
    );

    expect(await boards.sweepZones()).toEqual({
      withdrawnSegments: 0,
      withdrawnRides: 1,
      failed: MAXIMUM_LISTED_RIDES,
    });
    expect(withdrawals.mock.calls).toEqual(firstOf(MAXIMUM_LISTED_RIDES + 1));
  });

  it('makes no more withdrawal calls in one sweep than its bound, every one refused, and counts the rest as not done', async () => {
    const { boards, withdrawals, firstOf } = await manyListed(
      MAXIMUM_SWEEP_WITHDRAWAL_CALLS + 1,
      () => false,
    );

    expect(await boards.sweepZones()).toEqual({
      withdrawnSegments: 0,
      withdrawnRides: 0,
      failed: MAXIMUM_SWEEP_WITHDRAWAL_CALLS + 1,
    });
    expect(withdrawals.mock.calls).toEqual(firstOf(MAXIMUM_SWEEP_WITHDRAWAL_CALLS));
  });
});
