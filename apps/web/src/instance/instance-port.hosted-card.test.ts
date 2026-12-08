// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **The hosted instance's card, compiled into the app, against the REAL
 * instance** — #3510, ADR 0105 D-2.5 (extending ADR 0047 D-6).
 *
 * `apps/instance`'s own handler, identity and sealed routes over a real
 * SQLite file, reached through `send` with no network, as
 * `sealed-keys-kept.test.ts` reaches them. The port is handed the card the
 * build would compile (`hostedCard`), and every outcome is read back the way
 * the Instance screen reads it: the choice it offers, `connect`, `keys` and
 * `current`.
 *
 * - The app pins from the compiled card exactly as from a scanned one, and
 *   refuses loudly — sending nothing sealed and keeping nothing — when the
 *   instance at that address serves another identity key.
 * - A planned rotation ships the new card in the next build, and the
 *   endorsement flow still asks the rider (ADR 0047 D-5, D-14 Q8).
 * - After a compromised rotation the instance refuses an old build's sealed
 *   requests and serves a current build's (ADR 0105 D-2.5), and the app says
 *   to update.
 * - A copy loaded from a website is offered no hosted instance, and nothing
 *   sealed (ADR 0047 D-11, ADR 0105 D-1.6).
 */

import { unixSeconds } from '@onyourleft/domain';
import { ensureDeviceSigningKey } from '@onyourleft/store';
import {
  createStoreHarness,
  type PersistentStore,
  type StoreHarness,
} from '@onyourleft/store/testing';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';

import { ensureLocalAthlete, LOCAL_ATHLETE } from '../local-athlete';
import { APP_UPDATE_TEXT, APP_VERSION } from './app-version';
import { hostedChoiceOf } from './hosted-card';
import {
  INSTANCE_KEY_TEXT,
  sealedRouteGate,
  WEB_BUILD_TEXT,
  type LoadedFrom,
} from './instance-pin';
import {
  createInstancePort,
  INSTANCE_SESSION_STORAGE_KEY,
  type InstanceStorage,
} from './instance-port';
import type { InstanceSend } from './instance-transport';
import { readInstanceAccount } from './sign-in';
import { LOADED_FROM_A_WEBSITE, LOADED_LOCALLY } from './testing';

interface IdentityInstance {
  readonly instance: { handler(request: Request): Promise<Response> };
  readonly clock: { ms: number };
  readonly instanceKeys: {
    show(): Promise<{ readonly card: string }>;
    rotateIdentity(options: { readonly compromised: boolean }): Promise<unknown>;
  };
  close(): Promise<void>;
}

interface IdentityTesting {
  readonly TEST_ORIGIN: string;
  startIdentityInstance(options?: { minimumAppVersion?: string }): Promise<IdentityInstance>;
}

const INSTANCE = (path: string): string =>
  new URL(`../../../instance/src/${path}`, import.meta.url).href;
const NOW = unixSeconds(1_790_000_000);
const KEYS = 'GET /v1/instance/keys';
const SEALED = 'POST /v1/sealed';

let testing: IdentityTesting;
const worlds: IdentityInstance[] = [];
const harnesses: StoreHarness[] = [];

beforeAll(async () => {
  testing = (await import(
    /* @vite-ignore */ INSTANCE('auth/identity-testing.ts')
  )) as IdentityTesting;
});

afterEach(async () => {
  for (const world of worlds.splice(0)) await world.close();
  for (const harness of harnesses.splice(0)) await harness.destroy();
});

async function world(options: { minimumAppVersion?: string } = {}) {
  const w = await testing.startIdentityInstance(options);
  worlds.push(w);
  const seen: string[] = [];
  const send: InstanceSend = async (url, init) => {
    seen.push(`${init.method ?? 'GET'} ${new URL(url).pathname}`);
    return w.instance.handler(new Request(url, init));
  };
  return { w, send, seen, card: (await w.instanceKeys.show()).card };
}

function mapStorage(): InstanceStorage {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => void map.set(key, value),
    removeItem: (key) => void map.delete(key),
  };
}

/** What a device keeps across copies of the app: its instance storage and its store, with its key. */
interface Kept {
  readonly storage: InstanceStorage;
  readonly store: () => Promise<PersistentStore>;
}

function keptByANewDevice(): Kept {
  const harness = createStoreHarness();
  harnesses.push(harness);
  let open: PersistentStore | undefined;
  return {
    storage: mapStorage(),
    store: async () => {
      if (open === undefined) {
        await harness.write((opened) => {
          open = opened;
          return Promise.resolve();
        });
      }
      return open as PersistentStore;
    },
  };
}

/**
 * A copy of the app on a device: `build` is what it was built with, and
 * `kept` what the device already holds (a new device unless given) — so a
 * later build on the same device is the same `kept` with another `build`.
 */
function device(
  send: InstanceSend,
  build: { hostedCard: string; appVersion?: string; loadedFrom?: LoadedFrom },
  kept: Kept = keptByANewDevice(),
) {
  const { storage, store } = kept;
  const port = createInstancePort({
    storage,
    loadedFrom: build.loadedFrom ?? LOADED_LOCALLY,
    signingKey: async () =>
      ensureDeviceSigningKey(await store(), LOCAL_ATHLETE, { now: () => NOW }),
    ensureLocalAthlete: async () => ensureLocalAthlete(await store(), NOW),
    send,
    now: () => NOW * 1000,
    hostedCard: build.hostedCard,
    ...(build.appVersion === undefined ? {} : { appVersion: build.appVersion }),
  });
  return { port, storage, kept };
}

describe('pinning from the card compiled into the app — #3510, ADR 0105 D-2.5', () => {
  it('offers the hosted instance from the compiled card, then pins from it as from a scanned card', async () => {
    const { send, seen, card } = await world();
    const { port, storage } = device(send, { hostedCard: card });
    const choice = port.hostedChoice?.();
    expect(choice).toEqual(hostedChoiceOf(card));
    expect(choice?.origin).toBe(testing.TEST_ORIGIN);
    // Offering it asked nothing of anyone.
    expect(seen).toEqual([]);

    expect(await port.connect(choice?.origin ?? '', 'Anna', choice?.card ?? '')).toMatchObject({
      kind: 'connected',
    });
    // The keys were checked against the card BEFORE anything was sent sealed.
    expect(seen[0]).toBe(KEYS);
    expect(seen).toContain(SEALED);
    // Read back as the screen reads it: the pin is the compiled card's fingerprint.
    expect(readInstanceAccount(storage)?.pin).toBe(choice?.fingerprint);
    expect(await port.keys()).toMatchObject({ kind: 'trusted', pinned: choice?.fingerprint });
    expect(await port.current()).toMatchObject({ kind: 'connected', displayName: 'Anna' });
  });

  it('refuses loudly, sends nothing sealed and keeps nothing, when the instance serves another key', async () => {
    // The card compiled into the build is another identity's, for the same address.
    const other = await world();
    const { send, seen } = await world();
    const { port, storage } = device(send, { hostedCard: other.card });
    const choice = port.hostedChoice?.();
    expect(choice?.origin).toBe(testing.TEST_ORIGIN);
    expect(await port.connect(choice?.origin ?? '', 'Anna', choice?.card ?? '')).toEqual({
      kind: 'refused',
      text: INSTANCE_KEY_TEXT.mismatch,
    });
    expect(seen).not.toContain(SEALED);
    expect(seen.every((each) => each === KEYS)).toBe(true);
    expect(readInstanceAccount(storage)).toBeUndefined();
  });
});

describe('a planned rotation ships the new card in the next build — #3510, ADR 0047 D-5', () => {
  it('still asks the rider before the next build’s card replaces the pin', async () => {
    const { w, send, card } = await world();
    const before = device(send, { hostedCard: card });
    expect(await before.port.connect(testing.TEST_ORIGIN, 'Anna', card)).toMatchObject({
      kind: 'connected',
    });
    await w.instanceKeys.rotateIdentity({ compromised: false });
    const next = (await w.instanceKeys.show()).card;

    // The next build carries the new card; the device keeps what it stored.
    const after = device(send, { hostedCard: next }, before.kept);
    expect(await after.port.keys()).toMatchObject({ kind: 'needs-new-card' });
    const choice = after.port.hostedChoice?.();
    expect(choice?.card).toBe(next);
    // The endorsement flow asks: the card is shown beside the pin, never kept here.
    expect(await after.port.offerCard(choice?.card ?? '')).toMatchObject({
      kind: 'confirm',
      offered: choice?.fingerprint,
    });
    expect(readInstanceAccount(after.storage)?.pin).toBe(hostedChoiceOf(card)?.fingerprint);
    expect(await after.port.confirmCard(choice?.card ?? '')).toEqual({ kind: 'pinned' });
    expect(await after.port.keys()).toMatchObject({
      kind: 'trusted',
      pinned: choice?.fingerprint,
    });
  });
});

describe('after a compromised rotation, an old build is told to update — #3510, ADR 0105 D-2.5', () => {
  // The build under test is the release version; an older one is below it.
  const CURRENT = APP_VERSION ?? '0.0.0';
  const OLD = '0.0.1';

  it('refuses an old build’s sign-in in the app’s words, and registers nobody', async () => {
    expect(CURRENT).not.toBe(OLD);
    const { send, seen, card } = await world({ minimumAppVersion: CURRENT });
    const old = device(send, { hostedCard: card, appVersion: OLD });
    expect(await old.port.connect(testing.TEST_ORIGIN, 'Anna', card)).toEqual({
      kind: 'refused',
      text: APP_UPDATE_TEXT,
    });
    // It got as far as the sealed route, where the instance refused it.
    expect(seen).toContain(SEALED);
    expect(old.storage.getItem(INSTANCE_SESSION_STORAGE_KEY)).toBeNull();
  });

  it('serves a current build, and tells a device whose app is still old to update', async () => {
    const { send, card } = await world({ minimumAppVersion: CURRENT });
    const current = device(send, { hostedCard: card });
    expect(await current.port.connect(testing.TEST_ORIGIN, 'Anna', card)).toMatchObject({
      kind: 'connected',
    });
    expect(await current.port.current()).toMatchObject({ kind: 'connected' });

    // The same device's storage, read by an older copy of the app.
    const old = device(send, { hostedCard: card, appVersion: OLD }, current.kept);
    expect(await old.port.current()).toEqual({
      kind: 'unreadable',
      origin: testing.TEST_ORIGIN,
      text: APP_UPDATE_TEXT,
    });
  });
});

describe('a copy loaded from a website — #3510, ADR 0047 D-11, ADR 0105 D-1.6', () => {
  it('is offered no hosted instance, and nothing sealed for it, sync included', async () => {
    const { card } = await world();
    const send: InstanceSend = () => Promise.reject(new Error('nothing may be sent'));
    const web = device(send, { hostedCard: card, loadedFrom: LOADED_FROM_A_WEBSITE });
    expect(web.port.hostedChoice?.()).toBeUndefined();
    // Even a device holding the hosted card's pin seals nothing from a website's copy.
    const choice = hostedChoiceOf(card);
    expect(
      sealedRouteGate(
        { origin: choice?.origin ?? '', instanceAthleteId: 'a', pin: choice?.fingerprint ?? '' },
        LOADED_FROM_A_WEBSITE,
      ),
    ).toEqual({ kind: 'web-build', text: WEB_BUILD_TEXT });
  });

  it('is offered nothing by a build that compiled no card', () => {
    const send: InstanceSend = () => Promise.reject(new Error('nothing may be sent'));
    const none = device(send, { hostedCard: 'oyl-instance:https://hosted.example#PLACEHOLDER' });
    expect(none.port.hostedChoice?.()).toBeUndefined();
  });
});
