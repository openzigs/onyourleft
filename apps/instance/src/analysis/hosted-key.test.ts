// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The hosted model key's seal (#1097): the operator's secret, AES-256-GCM with
 * a fresh nonce on every write, the URL and model bound in, and a key that
 * will not open read as a state rather than thrown.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  hostedConsentInForce,
  hostedKeyFrom,
  hostedKeyState,
  hostedModelFrom,
  hostedOriginOf,
  hostedUrlFrom,
  importSecretKey,
  jobHostedKeyState,
  jobKeyHolder,
  MAXIMUM_HOSTED_KEY_LENGTH,
  MAXIMUM_HOSTED_MODEL_NAME,
  openHostedKey,
  ownHostedKeyState,
  readSecretKey,
  sealHostedKey,
} from './hosted-key.ts';
import { MARKER, MARKER_KEY, secretText } from './hosted-key-testing.ts';
import type { SqlStore } from '../store/sql-store.ts';
import {
  ATHLETE_A,
  ATHLETE_B,
  createStoreHarness,
  registrationFixture,
  type StoreHarness,
} from '../store/testing/index.ts';

async function secret(fill: number) {
  const read = readSecretKey(secretText(fill));
  if (read.kind !== 'ok') throw new Error('the fixture secret did not read');
  return importSecretKey(read.bytes);
}

const KEY = MARKER_KEY;
const URL_TEXT = 'https://models.example/v1';

describe('the operator’s secret', () => {
  it('reads 32 bytes of base64, and nothing else', () => {
    expect(readSecretKey(undefined)).toEqual({ kind: 'unset' });
    expect(readSecretKey('  ')).toEqual({ kind: 'unset' });
    expect(readSecretKey(secretText(7)).kind).toBe('ok');
    expect(readSecretKey(` ${secretText(7)}\n`).kind).toBe('ok');
    // 31 bytes, 33 bytes, not base64 at all.
    expect(readSecretKey(btoa('x'.repeat(31)))).toEqual({ kind: 'malformed' });
    expect(readSecretKey(btoa('x'.repeat(33)))).toEqual({ kind: 'malformed' });
    expect(readSecretKey('not base64 at all!')).toEqual({ kind: 'malformed' });
  });

  it('is imported non-extractable', async () => {
    const key = await secret(1);
    expect(key.extractable).toBe(false);
    await expect(crypto.subtle.exportKey('raw', key)).rejects.toThrow();
  });
});

describe('the hosted URL', () => {
  it('is https: only — an http: URL is refused', () => {
    expect(hostedUrlFrom(URL_TEXT).ok).toBe(true);
    expect(hostedUrlFrom('http://models.example/v1')).toEqual({
      ok: false,
      problem: '--url must be https:.',
    });
    expect(hostedUrlFrom('not a url').ok).toBe(false);
  });

  it('is NOT held to the local-address rule: a public host is what a hosted service is', () => {
    expect(hostedUrlFrom('https://api.public-model.example/v1').ok).toBe(true);
  });

  it('carries no credentials, query or fragment', () => {
    expect(hostedUrlFrom('https://user:pass@models.example/v1').ok).toBe(false);
    expect(hostedUrlFrom('https://models.example/v1?key=x').ok).toBe(false);
    expect(hostedUrlFrom('https://models.example/v1#x').ok).toBe(false);
  });
});

describe('the key as standard input gives it', () => {
  it('takes one line, its line ending off', () => {
    expect(hostedKeyFrom(`${KEY}\n`)).toBe(KEY);
    expect(hostedKeyFrom(`${KEY}\r\n`)).toBe(KEY);
    expect(hostedKeyFrom(KEY)).toBe(KEY);
  });

  it('refuses nothing, two lines, a space, or too much', () => {
    expect(hostedKeyFrom('')).toBeUndefined();
    expect(hostedKeyFrom('\n')).toBeUndefined();
    expect(hostedKeyFrom(`${KEY}\n${KEY}\n`)).toBeUndefined();
    expect(hostedKeyFrom('sk two words')).toBeUndefined();
    expect(hostedKeyFrom('k'.repeat(MAXIMUM_HOSTED_KEY_LENGTH + 1))).toBeUndefined();
    expect(hostedKeyFrom('k'.repeat(MAXIMUM_HOSTED_KEY_LENGTH))).toBeDefined();
  });
});

describe('sealing and opening', () => {
  it('opens what it sealed, and the ciphertext does not hold the key', async () => {
    const secretKey = await secret(1);
    const sealed = await sealHostedKey(secretKey, {
      athleteId: 'a',
      url: URL_TEXT,
      model: 'm',
      key: KEY,
    });
    expect(new TextDecoder('latin1').decode(sealed.ciphertext)).not.toContain(MARKER);
    expect(sealed.iv).toHaveLength(12);
    expect(
      await openHostedKey(secretKey, { athleteId: 'a', url: URL_TEXT, model: 'm', ...sealed }),
    ).toBe(KEY);
  });

  it('draws a fresh nonce for every seal', async () => {
    const secretKey = await secret(1);
    const one = await sealHostedKey(secretKey, {
      athleteId: 'a',
      url: URL_TEXT,
      model: 'm',
      key: KEY,
    });
    const two = await sealHostedKey(secretKey, {
      athleteId: 'a',
      url: URL_TEXT,
      model: 'm',
      key: KEY,
    });
    expect(one.iv).not.toEqual(two.iv);
    expect(one.ciphertext).not.toEqual(two.ciphertext);
  });

  it('will not open with another secret — and says so rather than throwing', async () => {
    const sealed = await sealHostedKey(await secret(1), {
      athleteId: 'a',
      url: URL_TEXT,
      model: 'm',
      key: KEY,
    });
    expect(
      await openHostedKey(await secret(2), {
        athleteId: 'a',
        url: URL_TEXT,
        model: 'm',
        ...sealed,
      }),
    ).toBe(undefined);
  });

  it('will not open once its URL or its model is edited: the key cannot be pointed elsewhere', async () => {
    const secretKey = await secret(1);
    const sealed = await sealHostedKey(secretKey, {
      athleteId: 'a',
      url: URL_TEXT,
      model: 'm',
      key: KEY,
    });
    expect(
      await openHostedKey(secretKey, {
        athleteId: 'a',
        url: 'https://attacker.example/v1',
        model: 'm',
        ...sealed,
      }),
    ).toBeUndefined();
    expect(
      await openHostedKey(secretKey, { athleteId: 'a', url: URL_TEXT, model: 'n', ...sealed }),
    ).toBeUndefined();
  });

  it('will not open once its athlete is edited: the key cannot be moved to another rider', async () => {
    const secretKey = await secret(1);
    const sealed = await sealHostedKey(secretKey, {
      athleteId: 'a',
      url: URL_TEXT,
      model: 'm',
      key: KEY,
    });
    expect(
      await openHostedKey(secretKey, { athleteId: 'b', url: URL_TEXT, model: 'm', ...sealed }),
    ).toBeUndefined();
  });
});

describe('the state the instance reads', () => {
  it('is none, no-secret, unreadable or held — and only held carries the key', async () => {
    const secretKey = await secret(1);
    const sealed = await sealHostedKey(secretKey, {
      athleteId: 'a',
      url: URL_TEXT,
      model: 'm',
      key: KEY,
    });
    const held = {
      getHostedModelKey: () =>
        Promise.resolve({ athleteId: 'a', url: URL_TEXT, model: 'm', setAt: 1, ...sealed }),
    };
    const none = { getHostedModelKey: () => Promise.resolve(undefined) };

    expect(await hostedKeyState(none, secretKey)).toEqual({ kind: 'none' });
    expect(await hostedKeyState(held, undefined)).toEqual({
      kind: 'no-secret',
      url: URL_TEXT,
      model: 'm',
    });
    expect(await hostedKeyState(held, await secret(2))).toEqual({
      kind: 'unreadable',
      url: URL_TEXT,
      model: 'm',
    });
    expect(await hostedKeyState(held, secretKey)).toEqual({
      kind: 'held',
      url: URL_TEXT,
      model: 'm',
      athleteId: 'a',
      key: KEY,
    });
  });
});

describe('an athlete’s OWN key (#1199: bring-your-own only)', () => {
  async function sealedFor(athleteId: string, secretKey: Awaited<ReturnType<typeof secret>>) {
    return {
      athleteId,
      url: URL_TEXT,
      model: 'm',
      setAt: 1,
      ...(await sealHostedKey(secretKey, { athleteId, url: URL_TEXT, model: 'm', key: KEY })),
    };
  }

  it('is the key the rider stored, before the operator’s', async () => {
    const secretKey = await secret(1);
    const store = {
      getAthleteHostedKey: (athleteId: string) =>
        athleteId === 'a' ? sealedFor('a', secretKey) : Promise.resolve(undefined),
      getHostedModelKey: async () => ({
        ...(await sealedFor('a', secretKey)),
        model: 'the-operators',
      }),
    };
    expect(await ownHostedKeyState(store, secretKey, 'a')).toMatchObject({
      kind: 'held',
      athleteId: 'a',
      model: 'm',
    });
  });

  it('carries what the rider said their model needs to reason, when they said (#1268)', async () => {
    const secretKey = await secret(1);
    const sealed = { ...(await sealedFor('a', secretKey)), reasoningTokens: 2_048 };
    const store = {
      getAthleteHostedKey: () => Promise.resolve(sealed),
      getHostedModelKey: () => Promise.resolve(undefined),
    };
    expect(await ownHostedKeyState(store, secretKey, 'a')).toMatchObject({
      kind: 'held',
      reasoningTokens: 2_048,
    });
    const silent = { ...store, getAthleteHostedKey: () => sealedFor('a', secretKey) };
    expect(await ownHostedKeyState(silent, secretKey, 'a')).not.toHaveProperty('reasoningTokens');
  });

  it('is the operator’s one key for the operator’s own jobs, and NOBODY else’s', async () => {
    const secretKey = await secret(1);
    const store = {
      getAthleteHostedKey: () => Promise.resolve(undefined),
      getHostedModelKey: () => sealedFor('a', secretKey),
    };
    expect(await ownHostedKeyState(store, secretKey, 'a')).toMatchObject({
      kind: 'held',
      athleteId: 'a',
    });
    // The owner, 2026-10-09: "Operator key is not shared with riders."
    expect(await ownHostedKeyState(store, secretKey, 'b')).toEqual({ kind: 'none' });
  });

  it('is unreadable or no-secret, never thrown, when it cannot be opened', async () => {
    const sealed = await sealedFor('b', await secret(1));
    const store = {
      getAthleteHostedKey: () => Promise.resolve(sealed),
      getHostedModelKey: () => Promise.resolve(undefined),
    };
    expect(await ownHostedKeyState(store, await secret(2), 'b')).toEqual({
      kind: 'unreadable',
      url: URL_TEXT,
      model: 'm',
    });
    expect(await ownHostedKeyState(store, undefined, 'b')).toEqual({
      kind: 'no-secret',
      url: URL_TEXT,
      model: 'm',
    });
  });
});

describe('a model name and an origin, as a rider gives them (#1199)', () => {
  it('takes a model name of printable characters, and nothing else', () => {
    expect(hostedModelFrom(' a-model ')).toBe('a-model');
    expect(hostedModelFrom('')).toBeUndefined();
    expect(hostedModelFrom('a model')).toBeUndefined();
    expect(hostedModelFrom('x'.repeat(MAXIMUM_HOSTED_MODEL_NAME))).toBeDefined();
    expect(hostedModelFrom('x'.repeat(MAXIMUM_HOSTED_MODEL_NAME + 1))).toBeUndefined();
  });

  it('reads an https URL or origin as its origin, and refuses anything else', () => {
    expect(hostedOriginOf('https://models.example')).toBe('https://models.example');
    expect(hostedOriginOf('https://models.example/')).toBe('https://models.example');
    expect(hostedOriginOf('https://Models.Example:8443/v1')).toBe('https://models.example:8443');
    expect(hostedOriginOf('http://models.example')).toBeUndefined();
    expect(hostedOriginOf('models.example')).toBeUndefined();
    expect(hostedOriginOf('https://user:pass@models.example')).toBeUndefined();
  });
});

describe('the key a job runs on (#3512, ADR 0105 D-6.1)', () => {
  /**
   * The operator's one key, held for `op`; no rider has a key of their own,
   * and `b` agreed to the shared key at its origin (#3991), unless `consent`
   * says otherwise. With no secret, a key that WOULD be opened reads `no-secret`.
   * #4071: the key's holder `op` and another rider `c` agreed to the shared key
   * at its origin whatever `b` did; a read of anyone's row but `b`'s own would
   * open the key on `b`'s refused consent.
   */
  const otherRows: Readonly<Record<string, { readonly origin: string; readonly shared: true }>> = {
    op: { origin: 'https://models.example', shared: true },
    c: { origin: 'https://models.example', shared: true },
  };
  const storeWith = (
    consent?: { readonly origin: string; readonly shared?: boolean },
    others = otherRows,
  ) => ({
    getAthleteHostedKey: () => Promise.resolve(undefined),
    getHostedModelKey: () =>
      Promise.resolve({
        athleteId: 'op',
        url: 'https://models.example/v1',
        model: 'a-model',
        iv: new Uint8Array(12),
        ciphertext: new Uint8Array([1]),
        setAt: 1,
      }),
    getHostedConsent: (athleteId: string) => {
      const row = athleteId === 'b' ? consent : others[athleteId];
      return Promise.resolve(row === undefined ? undefined : { athleteId, recordedAt: 1, ...row });
    },
  });
  const store = storeWith({ origin: 'https://models.example', shared: true });

  const reservations = {
    hasHostedAiReservation: (athleteId: string, jobId: string) =>
      Promise.resolve(athleteId === 'b' && jobId === 'job-1'),
    release: () => Promise.resolve(),
  };

  it('never reaches for the operator’s key on another rider’s behalf while Share mode is off', async () => {
    expect(await jobHostedKeyState(store, undefined, 'b', 'job-1', reservations, false)).toEqual({
      kind: 'none',
    });
    expect((await jobHostedKeyState(store, undefined, 'op', 'job-1', undefined, false)).kind).toBe(
      'no-secret',
    );
  });

  it('reaches for it for any rider with no key of their own while Share mode is on, for an admitted job only', async () => {
    expect(await jobHostedKeyState(store, undefined, 'b', 'job-1', reservations, true)).toEqual({
      kind: 'no-secret',
      url: 'https://models.example/v1',
      model: 'a-model',
    });
    expect(await jobHostedKeyState(store, undefined, 'b', 'job-2', reservations, true)).toEqual({
      kind: 'unadmitted',
    });
    // Fails closed: a shared key with nothing to check a reservation in is not opened.
    expect(await jobHostedKeyState(store, undefined, 'b', 'job-1', undefined, true)).toEqual({
      kind: 'unadmitted',
    });
  });

  it('opens it for another rider only on a consent they gave to the shared key, at its origin, whatever the start’s sweep did (#3991, the Fable review of #3999)', async () => {
    for (const consent of [
      // Recorded under a key of their own's words, or while Share mode was off:
      // left behind by a start whose sweep failed, or written after a
      // withdrawal it raced.
      { origin: 'https://models.example' },
      { origin: 'https://models.example', shared: false },
      // Given to the shared key, at another origin.
      { origin: 'https://other-models.example', shared: true },
      undefined,
    ]) {
      expect(
        await jobHostedKeyState(storeWith(consent), undefined, 'b', 'job-1', reservations, true),
      ).toEqual({ kind: 'unadmitted' });
    }
    // #4106: two origins it cannot read are never one: a key and a consent at
    // no `https:` origin are refused, not matched.
    const unreadable = {
      ...storeWith({ origin: 'http://models.example', shared: true }),
      getHostedModelKey: async () => ({
        ...(await storeWith().getHostedModelKey()),
        url: 'http://models.example/v1',
      }),
    };
    expect(
      await jobHostedKeyState(unreadable, undefined, 'b', 'job-1', reservations, true),
    ).toEqual({ kind: 'unadmitted' });
    // The key's holder needs no consent to the shared key: it is their own.
    expect(
      (await jobHostedKeyState(storeWith(undefined, {}), undefined, 'op', 'job-1', undefined, true))
        .kind,
    ).toBe('no-secret');
  });
});

describe('the key a job runs on, where the project’s key is metered (#3513)', () => {
  const row = (athleteId: string) => ({
    athleteId,
    url: 'https://models.example/v1',
    model: 'a-model',
    iv: new Uint8Array(12),
    ciphertext: new Uint8Array([1]),
    setAt: 1,
  });
  /** The operator's one key, held for `op`; with no secret, a key that WOULD be opened reads `no-secret`. */
  const store = (own: boolean) => ({
    getAthleteHostedKey: () => Promise.resolve(own ? row('op') : undefined),
    getHostedModelKey: () => Promise.resolve(row('op')),
    getHostedConsent: () => Promise.resolve(undefined),
  });
  const reserved = (jobIds: readonly string[]) => ({
    hasHostedAiReservation: vi.fn((athleteId: string, jobId: string) =>
      Promise.resolve(athleteId === 'op' && jobIds.includes(jobId)),
    ),
    release: vi.fn(() => Promise.resolve()),
  });

  it('decides whose key it is in one place: the rider’s own, else the project’s for its holder, else none', async () => {
    expect((await jobKeyHolder(store(true), 'op')).on).toBe('own');
    expect((await jobKeyHolder(store(false), 'op')).on).toBe('project');
    expect((await jobKeyHolder(store(false), 'b')).on).toBe('none');
  });

  it('opens the project’s key only for a job holding a reservation on it, and never with no job', async () => {
    const reservations = reserved(['job-1']);
    expect(
      (await jobHostedKeyState(store(false), undefined, 'op', 'job-1', reservations)).kind,
    ).toBe('no-secret');
    expect(await jobHostedKeyState(store(false), undefined, 'op', 'job-2', reservations)).toEqual({
      kind: 'unadmitted',
    });
    expect(await jobHostedKeyState(store(false), undefined, 'op', undefined, reservations)).toEqual(
      { kind: 'unadmitted' },
    );
  });

  it('marks the project’s key as the shared one in Share mode only, and asks for its credit before it is opened (#4002)', async () => {
    const opener = await secret(7);
    const { url, model } = row('op');
    const held = (athleteId: string) => async () => ({
      ...row(athleteId),
      ...(await sealHostedKey(opener, { athleteId, url, model, key: KEY })),
    });
    const project = { ...store(false), getHostedModelKey: held('op') };
    const read = (shared: boolean, mayUse?: (jobId: string) => boolean) =>
      jobHostedKeyState(project, opener, 'op', 'job-1', reserved(['job-1']), shared, mayUse);
    expect(await read(true)).toMatchObject({ kind: 'held', shared: { jobId: 'job-1' } });
    const alone = await read(false, () => false);
    expect(alone.kind).toBe('held');
    expect(alone).not.toHaveProperty('shared');

    // Refused before the key is opened: with no secret, opening it would say so.
    const mayUse = vi.fn(() => false);
    const refused = await jobHostedKeyState(
      project,
      undefined,
      'op',
      'job-1',
      reserved(['job-1']),
      true,
      mayUse,
    );
    expect(refused).toEqual({ kind: 'unadmitted' });
    expect(mayUse).toHaveBeenCalledExactlyOnceWith('job-1');

    // A key of the rider's own is opened whatever the shared key's credit is.
    const own = await jobHostedKeyState(
      { ...project, getAthleteHostedKey: held('op') },
      opener,
      'op',
      'job-1',
      reserved([]),
      true,
      mayUse,
    );
    expect(own.kind).toBe('held');
    expect(own).not.toHaveProperty('shared');
    expect(mayUse).toHaveBeenCalledOnce();
  });

  it('checks the reservation before it decrypts the project’s key, and decrypts nothing for a job without one', async () => {
    const opener = await secret(7);
    const sealed = {
      ...row('op'),
      ...(await sealHostedKey(opener, {
        athleteId: 'op',
        url: row('op').url,
        model: row('op').model,
        key: KEY,
      })),
    };
    const held = {
      getAthleteHostedKey: () => Promise.resolve(undefined),
      getHostedModelKey: () => Promise.resolve(sealed),
      getHostedConsent: () => Promise.resolve(undefined),
    };
    const decrypt = vi.spyOn(globalThis.crypto.subtle, 'decrypt');
    try {
      const reservations = { ...reserved(['job-1']), release: vi.fn(() => Promise.resolve()) };
      expect(await jobHostedKeyState(held, opener, 'op', 'job-2', reservations)).toEqual({
        kind: 'unadmitted',
      });
      expect(await jobHostedKeyState(held, opener, 'op', undefined, reservations)).toEqual({
        kind: 'unadmitted',
      });
      expect(decrypt).not.toHaveBeenCalled();
      // The same key, for the job that holds the reservation, is opened.
      expect((await jobHostedKeyState(held, opener, 'op', 'job-1', reservations)).kind).toBe(
        'held',
      );
      expect(decrypt).toHaveBeenCalledTimes(1);
    } finally {
      decrypt.mockRestore();
    }
  });

  it('asks no reservation of a key the rider stored, nor where nothing is metered', async () => {
    const reservations = reserved([]);
    expect(
      (await jobHostedKeyState(store(true), undefined, 'op', 'job-1', reservations)).kind,
    ).toBe('no-secret');
    expect(reservations.hasHostedAiReservation).not.toHaveBeenCalled();
    expect(reservations.release).toHaveBeenCalledWith('op', 'job-1');
    expect(
      (await jobHostedKeyState(store(false), undefined, 'op', undefined, undefined)).kind,
    ).toBe('no-secret');
    expect(await jobHostedKeyState(store(false), undefined, 'b', 'job-1', reservations)).toEqual({
      kind: 'none',
    });
  });
});

/** The store's lookup, and a release as `allowance.ts` §`release` makes it. */
const releasing = (store: SqlStore) => ({
  hasHostedAiReservation: (athleteId: string, jobId: string) =>
    store.hasHostedAiReservation(athleteId, jobId),
  release: async (athleteId: string, jobId: string) => {
    await store.settleHostedAi(athleteId, jobId, 'released');
  },
});

describe('a job admitted on the project’s key that runs on the rider’s own (#3513)', () => {
  let harness: StoreHarness | undefined;
  afterEach(async () => {
    await harness?.destroy();
    harness = undefined;
  });
  const MONTH = '2026-12';

  it('releases its reservation and gives the free write-up back, read on a fresh connection', async () => {
    harness = await createStoreHarness();
    const h = harness;
    await h.write((store) => store.registerAthlete(registrationFixture(ATHLETE_A)));
    // Admitted on the project's key: one free write-up counted, its worst case reserved.
    expect(
      await h.write((store) =>
        store.reserveHostedAi({
          jobId: 'job-1',
          athleteId: ATHLETE_A,
          month: MONTH,
          counter: 'free-write-ups',
          limit: 3,
          amount: 160_000,
          budget: 14_650_000,
          at: Date.UTC(2026, 11, 8),
        }),
      ),
    ).toBe('reserved');
    // Then, before it runs, the rider stores a key of their own.
    const opener = await secret(7);
    await h.write(async (store) =>
      store.putAthleteHostedKey(ATHLETE_A, {
        url: URL_TEXT,
        model: 'a-model',
        ...(await sealHostedKey(opener, {
          athleteId: ATHLETE_A,
          url: URL_TEXT,
          model: 'a-model',
          key: KEY,
        })),
        setAt: 2,
      }),
    );
    const state = await h.write((store) =>
      jobHostedKeyState(store, opener, ATHLETE_A, 'job-1', releasing(store)),
    );
    // It runs on the rider's own key …
    expect(state).toMatchObject({ kind: 'held', athleteId: ATHLETE_A, key: KEY });
    // … and the project's month and the rider's counter carry nothing of it.
    expect(await h.read((store) => store.hasHostedAiReservation(ATHLETE_A, 'job-1'))).toBe(false);
    expect(await h.read((store) => store.hostedAiMonth(MONTH))).toEqual({ reserved: 0, spent: 0 });
    expect(await h.read((store) => store.hostedAiUsage(ATHLETE_A, MONTH))).toMatchObject({
      freeWriteUps: 0,
    });
    // The run's own settlement afterwards finds nothing to count.
    expect(await h.write((store) => store.settleHostedAi(ATHLETE_A, 'job-1', { spent: 360 }))).toBe(
      false,
    );
    expect(await h.read((store) => store.hostedAiMonth(MONTH))).toEqual({ reserved: 0, spent: 0 });
  });

  it('never opens the project’s key once released, though both keys are held (#3991, the Fable review of #3976)', async () => {
    harness = await createStoreHarness();
    const h = harness;
    const opener = await secret(7);
    const PROJECT_KEY = 'sk-project-key-0123456789abcdef';
    await h.write(async (store) => {
      await store.registerAthlete(registrationFixture(ATHLETE_A));
      await store.registerAthlete(registrationFixture(ATHLETE_B));
      // The project's key, held for the operator B and shared in Share mode.
      await store.putHostedModelKey(ATHLETE_B, {
        url: 'https://project-models.example/v1',
        model: 'project-model',
        ...(await sealHostedKey(opener, {
          athleteId: ATHLETE_B,
          url: 'https://project-models.example/v1',
          model: 'project-model',
          key: PROJECT_KEY,
        })),
        setAt: 1,
      });
      await store.reserveHostedAi({
        jobId: 'job-1',
        athleteId: ATHLETE_A,
        month: MONTH,
        counter: 'free-write-ups',
        limit: 3,
        amount: 160_000,
        budget: 14_650_000,
        at: Date.UTC(2026, 11, 8),
      });
      // Then the rider stores a key of their own.
      await store.putAthleteHostedKey(ATHLETE_A, {
        url: URL_TEXT,
        model: 'a-model',
        ...(await sealHostedKey(opener, {
          athleteId: ATHLETE_A,
          url: URL_TEXT,
          model: 'a-model',
          key: KEY,
        })),
        setAt: 2,
      });
    });
    const state = await h.write((store) =>
      jobHostedKeyState(store, opener, ATHLETE_A, 'job-1', releasing(store), true),
    );
    // The rider's own key, its URL and model: never the project's.
    expect(state).toMatchObject({
      kind: 'held',
      athleteId: ATHLETE_A,
      key: KEY,
      url: URL_TEXT,
      model: 'a-model',
    });
    expect(JSON.stringify(state)).not.toContain(PROJECT_KEY);
    expect(await h.read((store) => store.hasHostedAiReservation(ATHLETE_A, 'job-1'))).toBe(false);
  });

  it('never opens the shared key on a consent written after the key was set under the own-key words, as a consent racing `operator model-key set` is (#3991, the Fable review of #3999)', async () => {
    harness = await createStoreHarness();
    const h = harness;
    const opener = await secret(7);
    const PROJECT_URL = 'https://project-models.example/v1';
    await h.write(async (store) => {
      await store.registerAthlete(registrationFixture(ATHLETE_A));
      await store.registerAthlete(registrationFixture(ATHLETE_B));
      await store.putHostedModelKey(ATHLETE_B, {
        url: PROJECT_URL,
        model: 'project-model',
        ...(await sealHostedKey(opener, {
          athleteId: ATHLETE_B,
          url: PROJECT_URL,
          model: 'project-model',
          key: KEY,
        })),
        setAt: 1,
      });
      await store.reserveHostedAi({
        jobId: 'job-1',
        athleteId: ATHLETE_A,
        month: MONTH,
        counter: 'free-write-ups',
        limit: 3,
        amount: 160_000,
        budget: 14_650_000,
        at: Date.UTC(2026, 11, 8),
      });
      // Read as not the shared key's, and written after the key's own withdrawal ran.
      await store.putHostedConsent(
        {
          athleteId: ATHLETE_A,
          origin: 'https://project-models.example',
          recordedAt: 2,
        },
        false,
      );
    });
    const decrypt = vi.spyOn(globalThis.crypto.subtle, 'decrypt');
    try {
      expect(
        await h.write((store) =>
          jobHostedKeyState(store, opener, ATHLETE_A, 'job-1', releasing(store), true),
        ),
      ).toEqual({ kind: 'unadmitted' });
      expect(decrypt).not.toHaveBeenCalled();
      // Agreed again under the shared key's words: it opens.
      await h.write((store) =>
        store.putHostedConsent(
          {
            athleteId: ATHLETE_A,
            origin: 'https://project-models.example',
            recordedAt: 3,
          },
          true,
        ),
      );
      expect(
        await h.write((store) =>
          jobHostedKeyState(store, opener, ATHLETE_A, 'job-1', releasing(store), true),
        ),
      ).toMatchObject({ kind: 'held', athleteId: ATHLETE_B, key: KEY });
    } finally {
      decrypt.mockRestore();
    }
  });
});

describe('hostedConsentInForce (#5119)', () => {
  const AT = 'https://service.example/v1';
  const OTHER = 'https://other.example/v1';
  const asked = (
    consent: { origin: string; shared?: true } | undefined,
    own: string | undefined,
    operators: { athleteId: string; url: string } | undefined,
    shared: boolean,
  ): Promise<boolean> =>
    hostedConsentInForce(
      {
        getHostedConsent: () =>
          Promise.resolve(
            consent === undefined ? undefined : { athleteId: 'a', recordedAt: 1, ...consent },
          ),
        getAthleteHostedKey: () => Promise.resolve(own === undefined ? undefined : { url: own }),
        getHostedModelKey: () => Promise.resolve(operators),
      } as unknown as SqlStore,
      'a',
      shared,
    );
  const GIVEN = { origin: 'https://service.example' };
  const TO_SHARED = { ...GIVEN, shared: true } as const;
  it.each([
    ['the rider’s own key, at its service', GIVEN, AT, undefined, false, true],
    ['their own key, at another service', GIVEN, OTHER, undefined, false, false],
    ['their own key, with none given', undefined, AT, undefined, false, false],
    ['no key at all', GIVEN, undefined, undefined, true, false],
    [
      'the operator’s key, held for them',
      GIVEN,
      undefined,
      { athleteId: 'a', url: AT },
      false,
      true,
    ],
    [
      'the operator’s key, not shared',
      TO_SHARED,
      undefined,
      { athleteId: 'b', url: AT },
      false,
      false,
    ],
    ['the shared key, given to it', TO_SHARED, undefined, { athleteId: 'b', url: AT }, true, true],
    [
      'the shared key, given to a key of their own',
      GIVEN,
      undefined,
      { athleteId: 'b', url: AT },
      true,
      false,
    ],
    [
      'the shared key, moved since',
      TO_SHARED,
      undefined,
      { athleteId: 'b', url: OTHER },
      true,
      false,
    ],
  ] as const)('%s', async (_what, consent, own, operators, shared, expected) => {
    expect(await asked(consent, own, operators, shared)).toBe(expected);
  });
});
