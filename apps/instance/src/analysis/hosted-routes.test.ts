// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * A rider's own hosted model key and hosted consent over HTTP (#1199, ADR
 * 0046 D-9 as the owner ruled it on 2026-10-09: bring-your-own keys only).
 *
 * Every route is called SEALED, as the app calls it (`IdentityInstance.call`),
 * through the real listener over a real database file; and each is called in
 * plaintext once to show the edge cannot reach it. What a rider stored is
 * read back through the same route, and through a fresh store.
 */

import { afterEach, describe, expect, it } from 'vitest';

import { testDevice, type IdentityInstance } from '../auth/identity-testing.ts';
import { openDatabase } from '../store/node-sqlite.ts';
import { writeHostedConsentRow } from '../store/testing/index.ts';
import { authorised, syncWorld } from '../sync/sync-testing.ts';
import {
  startFakeModelServer,
  type FakeModelServer,
  type ScriptedReply,
} from './fake-model-server-testing.ts';
import { MARKER, MARKER_KEY } from './hosted-key-testing.ts';
import {
  DEFAULT_HOSTED_TESTS,
  HOSTED_KEY_NEEDS_SECRET,
  type HostedStatus,
} from './hosted-settings.ts';
import {
  HOSTED_TEST_ANSWER_TOKENS,
  HOSTED_TEST_QUESTION,
  HOSTED_TEST_SYSTEM,
} from './hosted-test.ts';
import { MASKING_ITEM_KEY, readMaskingGuard } from './hosted.ts';

let world: IdentityInstance | undefined;
afterEach(async () => {
  await world?.close();
  world = undefined;
});

/** What the test world offers every rider (#2609): no local model, and hosted. */
const OFFERED = { local: false, hosted: true } as const;
const KEY_BODY = { url: 'https://models.example/v1', model: 'a-model', key: MARKER_KEY };

async function rider(w: IdentityInstance) {
  const device = await testDevice();
  const session = await w.signIn(device);
  return {
    device,
    token: session.body.sessionToken as string,
    athleteId: session.body.athleteId as string,
  };
}

describe('a rider’s own hosted key (#1199)', () => {
  it('is stored sealed, read back without the key, and never written in clear', async () => {
    const synced = await syncWorld(1);
    world = synced.world;
    const { token, athleteId } = synced.riders[0]!;
    world.clock.ms = 1_790_000_123_000;

    const set = await world.call('POST', '/v1/analysis/hosted/key', { token, body: KEY_BODY });
    expect(set.status, JSON.stringify(set.body)).toBe(200);
    const expected: HostedStatus = {
      key: {
        url: KEY_BODY.url,
        model: 'a-model',
        setAt: 1_790_000_123,
        reasoningTokens: null,
        setBy: 'app',
      },
      consent: null,
      offered: OFFERED,
      allowance: null,
    };
    expect(set.body).toEqual(expected);
    expect(await world.call('GET', '/v1/analysis/hosted', { token })).toEqual({
      status: 200,
      body: expected,
    });
    // A fresh store reads the sealed row: ciphertext, and the key nowhere on disk.
    const row = await world.freshRead((store) => store.getAthleteHostedKey(athleteId));
    expect(row?.ciphertext.byteLength).toBeGreaterThan(0);
    expect(await world.databaseBytes()).not.toContain(MARKER);
  });

  it('keeps what the rider says their model needs to reason, replaces it with the next key, and reads it back from a fresh store (#1268)', async () => {
    const synced = await syncWorld(1);
    world = synced.world;
    const { token, athleteId } = synced.riders[0]!;
    const set = await world.call('POST', '/v1/analysis/hosted/key', {
      token,
      body: { ...KEY_BODY, reasoningTokens: 2_048 },
    });
    expect(set.status, JSON.stringify(set.body)).toBe(200);
    expect((set.body as HostedStatus).key?.reasoningTokens).toBe(2_048);
    expect(
      ((await world.call('GET', '/v1/analysis/hosted', { token })).body as HostedStatus).key
        ?.reasoningTokens,
    ).toBe(2_048);
    const row = await world.freshRead((store) => store.getAthleteHostedKey(athleteId));
    expect(row?.reasoningTokens).toBe(2_048);
    // The next key says nothing: the figure is not carried over.
    await world.call('POST', '/v1/analysis/hosted/key', { token, body: KEY_BODY });
    const again = await world.freshRead((store) => store.getAthleteHostedKey(athleteId));
    expect(again?.reasoningTokens).toBeUndefined();
    const nulled = await world.call('POST', '/v1/analysis/hosted/key', {
      token,
      body: { ...KEY_BODY, reasoningTokens: null },
    });
    expect((nulled.body as HostedStatus).key?.reasoningTokens).toBeNull();
  });

  it.each([0, -1, 1.5, 16_385, '2048', true])(
    'refuses reasoningTokens %j, naming the field, and stores nothing (#1268)',
    async (bad) => {
      const synced = await syncWorld(1);
      world = synced.world;
      const { token, athleteId } = synced.riders[0]!;
      const refused = await world.call('POST', '/v1/analysis/hosted/key', {
        token,
        body: { ...KEY_BODY, reasoningTokens: bad },
      });
      expect(refused.status).toBe(400);
      expect(JSON.stringify(refused.body)).toContain('reasoningTokens');
      expect(JSON.stringify(refused.body)).not.toContain(MARKER);
      expect(
        await world.freshRead((store) => store.getAthleteHostedKey(athleteId)),
      ).toBeUndefined();
    },
  );

  it('is the caller’s alone: another rider reads nothing, and clearing theirs leaves it', async () => {
    const synced = await syncWorld(2);
    world = synced.world;
    const [a, b] = synced.riders;
    await world.call('POST', '/v1/analysis/hosted/key', { token: a!.token, body: KEY_BODY });
    expect(await world.call('GET', '/v1/analysis/hosted', { token: b!.token })).toEqual({
      status: 200,
      body: { key: null, consent: null, offered: OFFERED, allowance: null },
    });
    const cleared = await world.call('DELETE', '/v1/analysis/hosted/key', { token: b!.token });
    expect(cleared.body).toEqual({ key: null, consent: null, offered: OFFERED, allowance: null });
    expect(
      ((await world.call('GET', '/v1/analysis/hosted', { token: a!.token })).body as HostedStatus)
        .key,
    ).not.toBeNull();
  });

  it('clears the key the rider stored, and never the operator’s one key', async () => {
    const synced = await syncWorld(1);
    world = synced.world;
    const { token, athleteId } = synced.riders[0]!;
    await world.freshRead((store) =>
      store.putHostedModelKey(athleteId, {
        url: 'https://operator.example/v1',
        model: 'operators',
        iv: new Uint8Array(12),
        ciphertext: new Uint8Array([1]),
        setAt: 5,
      }),
    );
    // The operator's key, on the operator's own account, is theirs to read about.
    expect(
      ((await world.call('GET', '/v1/analysis/hosted', { token })).body as HostedStatus).key,
    ).toEqual({
      url: 'https://operator.example/v1',
      model: 'operators',
      setAt: 5,
      reasoningTokens: null,
      setBy: 'operator-command',
    });
    await world.call('POST', '/v1/analysis/hosted/key', { token, body: KEY_BODY });
    expect(
      ((await world.call('GET', '/v1/analysis/hosted', { token })).body as HostedStatus).key?.setBy,
    ).toBe('app');
    const cleared = await world.call('DELETE', '/v1/analysis/hosted/key', { token });
    expect((cleared.body as HostedStatus).key?.setBy).toBe('operator-command');
    expect(await world.freshRead((store) => store.getHostedModelKey())).toBeDefined();
  });

  it.each([
    ['an http: URL', { ...KEY_BODY, url: 'http://models.example/v1' }, 'url'],
    ['a URL with a password', { ...KEY_BODY, url: 'https://u:p@models.example/v1' }, 'url'],
    ['a model with a space', { ...KEY_BODY, model: 'a model' }, 'model'],
    ['a key with a space', { ...KEY_BODY, key: `${MARKER_KEY} more` }, 'key'],
    ['a key that is not a string', { ...KEY_BODY, key: 7 }, 'key'],
    ['a field it does not know', { ...KEY_BODY, shared: true }, 'shared'],
  ])('refuses %s, stores nothing, and never echoes the key', async (_why, body, field) => {
    const synced = await syncWorld(1);
    world = synced.world;
    const { token, athleteId } = synced.riders[0]!;
    const answer = await world.call('POST', '/v1/analysis/hosted/key', { token, body });
    expect(answer.status).toBe(400);
    const error = (answer.body as { error: { code: string; fields: { field: string }[] } }).error;
    expect(error.code).toBe('validation_failed');
    expect(error.fields.map((each) => each.field)).toContain(field);
    expect(JSON.stringify(answer.body)).not.toContain(MARKER);
    expect(await world.freshRead((store) => store.getAthleteHostedKey(athleteId))).toBeUndefined();
  });

  it('is refused unavailable, before the key is read, on an instance with no secret', async () => {
    world = (await syncWorld(0, { keyless: true })).world;
    const { token, athleteId } = await rider(world);
    const answer = await world.call('POST', '/v1/analysis/hosted/key', {
      token,
      // Not even a valid body: the secret is checked first.
      body: { ...KEY_BODY, url: 'not a url' },
    });
    expect(answer.status).toBe(503);
    expect(answer.body).toEqual({
      error: { code: 'unavailable', message: HOSTED_KEY_NEEDS_SECRET },
    });
    expect(await world.freshRead((store) => store.getAthleteHostedKey(athleteId))).toBeUndefined();
  });
});

describe('a rider’s own hosted consent (#1199, ADR 0046 Q10)', () => {
  it('names the ORIGIN of the endpoint given, and is withdrawn on request', async () => {
    const synced = await syncWorld(1);
    world = synced.world;
    const { token } = synced.riders[0]!;
    world.clock.ms = 1_790_000_456_000;
    const recorded = await world.call('POST', '/v1/analysis/hosted/consent', {
      token,
      body: { endpoint: 'https://Models.Example/v1/chat/' },
    });
    expect(recorded).toEqual({
      status: 200,
      body: {
        key: null,
        consent: { origin: 'https://models.example', recordedAt: 1_790_000_456 },
        offered: OFFERED,
        allowance: null,
      },
    });
    const withdrawn = await world.call('DELETE', '/v1/analysis/hosted/consent', { token });
    expect(withdrawn.body).toEqual({ key: null, consent: null, offered: OFFERED, allowance: null });
  });

  it('survives a key rotated at the same origin, and is withdrawn by a key at another', async () => {
    const synced = await syncWorld(1);
    world = synced.world;
    const { token } = synced.riders[0]!;
    await world.call('POST', '/v1/analysis/hosted/consent', {
      token,
      body: { endpoint: 'https://models.example' },
    });
    const rotated = await world.call('POST', '/v1/analysis/hosted/key', {
      token,
      body: { ...KEY_BODY, url: 'https://models.example/v2', key: 'sk-rotated' },
    });
    expect((rotated.body as HostedStatus).consent?.origin).toBe('https://models.example');
    const moved = await world.call('POST', '/v1/analysis/hosted/key', {
      token,
      body: { ...KEY_BODY, url: 'https://elsewhere.example/v1' },
    });
    expect((moved.body as HostedStatus).consent).toBeNull();
  });

  it.each([
    ['not a URL', { endpoint: 'models.example' }],
    ['http:', { endpoint: 'http://models.example' }],
    ['missing', {}],
  ])('refuses an endpoint that is %s', async (_why, body) => {
    const synced = await syncWorld(1);
    world = synced.world;
    const { token, athleteId } = synced.riders[0]!;
    const answer = await world.call('POST', '/v1/analysis/hosted/consent', { token, body });
    expect(answer.status).toBe(400);
    expect(await world.freshRead((store) => store.getHostedConsent(athleteId))).toBeUndefined();
  });
});

describe('the masking list goes with the consent and the key (#1251, owner ruling 2026-10-26)', () => {
  /** What the app stores before it records a consent (`hosted-settings.ts` §`sendMaskingGuard`). */
  const MASKING_BODY = JSON.stringify({ words: ['Zennor'], zones: [] });

  /** One rider (of two) holding a key, a consent naming its origin, and a masking list. */
  async function agreed() {
    const synced = await syncWorld(2);
    world = synced.world;
    const [a, b] = synced.riders;
    for (const each of [a!, b!]) {
      await world.call('POST', '/v1/analysis/hosted/key', { token: each.token, body: KEY_BODY });
      const put = await world.call('POST', `/v1/sync/items/masking/${MASKING_ITEM_KEY}`, {
        token: each.token,
        body: { body: MASKING_BODY },
      });
      expect(put.status, JSON.stringify(put.body)).toBe(200);
      await world.call('POST', '/v1/analysis/hosted/consent', {
        token: each.token,
        body: { endpoint: 'https://models.example' },
      });
    }
    return { w: world, a: a!, b: b! };
  }

  /** The masking list as a hosted job reads it (`hosted.ts` §`readMaskingGuard`), from a fresh store. */
  const guardOf = (w: IdentityInstance, athleteId: string) =>
    w.freshRead((store) => readMaskingGuard(store, athleteId));

  it.each([
    ['withdrawing the consent', 'DELETE', '/v1/analysis/hosted/consent', undefined],
    ['removing the key', 'DELETE', '/v1/analysis/hosted/key', undefined],
    [
      'storing a key at another origin, which withdraws the consent',
      'POST',
      '/v1/analysis/hosted/key',
      { ...KEY_BODY, url: 'https://elsewhere.example/v1' },
    ],
  ] as const)('is deleted on %s, and only the caller’s', async (_why, method, path, body) => {
    const { w, a, b } = await agreed();
    expect(await guardOf(w, a.athleteId)).toEqual({ words: ['Zennor'], zones: [] });

    const answer = await w.call(method, path, {
      token: a.token,
      ...(body === undefined ? {} : { body }),
    });
    expect(answer.status, JSON.stringify(answer.body)).toBe(200);

    expect(await guardOf(w, a.athleteId)).toBeUndefined();
    // Read back as the app would: the item is gone from the rider's own route.
    const read = await w.call('GET', `/v1/sync/items/masking/${MASKING_ITEM_KEY}`, {
      token: a.token,
    });
    expect(read.status).toBe(404);
    // Another rider's list is untouched.
    expect(await guardOf(w, b.athleteId)).toEqual({ words: ['Zennor'], zones: [] });
  });

  it('is kept by a key rotated at the same origin, which keeps the consent', async () => {
    const { w, a } = await agreed();
    const rotated = await w.call('POST', '/v1/analysis/hosted/key', {
      token: a.token,
      body: { ...KEY_BODY, url: 'https://models.example/v2', key: 'sk-rotated' },
    });
    expect((rotated.body as HostedStatus).consent?.origin).toBe('https://models.example');
    expect(await guardOf(w, a.athleteId)).toEqual({ words: ['Zennor'], zones: [] });
  });

  it('is kept where the operator’s own key still serves the account after the rider’s goes', async () => {
    const { w, a } = await agreed();
    await w.freshRead((store) =>
      store.putHostedModelKey(a.athleteId, {
        url: 'https://models.example/v1',
        model: 'operators',
        iv: new Uint8Array(12),
        ciphertext: new Uint8Array([1]),
        setAt: 5,
      }),
    );
    const cleared = await w.call('DELETE', '/v1/analysis/hosted/key', { token: a.token });
    expect((cleared.body as HostedStatus).key?.setBy).toBe('operator-command');
    expect(await guardOf(w, a.athleteId)).toEqual({ words: ['Zennor'], zones: [] });
  });

  it('is held again once the app sends it with a new agreement', async () => {
    const { w, a } = await agreed();
    await w.call('DELETE', '/v1/analysis/hosted/consent', { token: a.token });
    expect(await guardOf(w, a.athleteId)).toBeUndefined();
    const again = await w.call('POST', `/v1/sync/items/masking/${MASKING_ITEM_KEY}`, {
      token: a.token,
      body: { body: MASKING_BODY },
    });
    expect(again.status, JSON.stringify(again.body)).toBe(200);
    expect(await guardOf(w, a.athleteId)).toEqual({ words: ['Zennor'], zones: [] });
  });
});

describe('sealed only (ADR 0047 D-7, D-13)', () => {
  it.each([
    ['GET', '/v1/analysis/hosted', undefined],
    ['POST', '/v1/analysis/hosted/key', KEY_BODY],
    ['DELETE', '/v1/analysis/hosted/key', undefined],
    ['POST', '/v1/analysis/hosted/consent', { endpoint: 'https://models.example' }],
    ['DELETE', '/v1/analysis/hosted/consent', undefined],
    ['POST', '/v1/analysis/hosted/test', undefined],
  ] as const)('refuses %s %s in plaintext, and stores nothing', async (method, path, body) => {
    const synced = await syncWorld(1);
    world = synced.world;
    const { token, athleteId } = synced.riders[0]!;
    const answer = await world.call(method, path, {
      token,
      plain: true,
      ...(body === undefined ? {} : { body }),
    });
    expect(answer.status).toBe(403);
    expect((answer.body as { error: { code: string } }).error.code).toBe('sealed_required');
    expect(await world.freshRead((store) => store.getAthleteHostedKey(athleteId))).toBeUndefined();
    expect(await world.freshRead((store) => store.getHostedConsent(athleteId))).toBeUndefined();
  });
});

describe('exported and erased with the account (#1199, #35)', () => {
  it('exports that a key is held and the consent, never the key; erasure takes both', async () => {
    const synced = await syncWorld(1);
    world = synced.world;
    const { token, athleteId, recoveryCodes } = synced.riders[0]!;
    await world.call('POST', '/v1/analysis/hosted/key', { token, body: KEY_BODY });
    await world.call('POST', '/v1/analysis/hosted/consent', {
      token,
      body: { endpoint: 'https://models.example' },
    });

    const exported = await authorised(world, token, 'GET', '/v1/account/export');
    const text = await exported.text();
    expect(exported.status, text).toBe(200);
    const body = JSON.parse(text) as { hostedModelKey: unknown; hostedConsent: unknown };
    expect(body.hostedModelKey).toBe('a hosted model key is held');
    expect(body.hostedConsent).toMatchObject({ origin: 'https://models.example' });
    expect(text).not.toContain(MARKER);

    const erased = await authorised(world, token, 'DELETE', '/v1/account', {
      recoveryCode: recoveryCodes[0],
    });
    expect(erased.status, await erased.clone().text()).toBeLessThan(300);
    expect(await world.freshRead((store) => store.getAthleteHostedKey(athleteId))).toBeUndefined();
    expect(await world.freshRead((store) => store.getHostedConsent(athleteId))).toBeUndefined();
  });

  it('exports null consent for an athlete with none', async () => {
    const synced = await syncWorld(1);
    world = synced.world;
    const exported = await authorised(world, synced.riders[0]!.token, 'GET', '/v1/account/export');
    expect(((await exported.json()) as { hostedConsent: unknown }).hostedConsent).toBeNull();
  });
});

describe('the test question (#1251, #1104 B1 question 2)', () => {
  const ENDPOINT = 'https://models.example';
  /** A word the rider asked to have masked: it must be in nothing the service is sent. */
  const RIDER_WORD = 'Zennor';
  let model: FakeModelServer | undefined;
  afterEach(async () => {
    await model?.close();
    model = undefined;
  });

  /**
   * One rider on an instance whose hosted requests reach a scripted model
   * server in place of the internet, with whichever of the key, the consent
   * and the masking item the case names — each stored through its own sealed
   * route, as the app stores it.
   */
  async function ready(
    script: ScriptedReply[],
    has: {
      readonly key?: Readonly<Record<string, unknown>> | false;
      readonly consent?: string | false;
      readonly masking?: boolean;
      /** Each request reaches the service only once this resolves (#1311). */
      readonly hold?: Promise<void>;
    } = {},
  ) {
    const started = await startFakeModelServer(script);
    model = started;
    const sent: { url: string; authorization: string | null; body: string }[] = [];
    let reached: () => void = () => undefined;
    /** Resolves once the first request has been handed to the service. */
    const firstSent = new Promise<void>((resolve) => {
      reached = resolve;
    });
    const base = KEY_BODY.url.replace(/\/+$/, '');
    const hostedFetch = ((input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      sent.push({
        url,
        authorization: new Headers(init?.headers).get('authorization'),
        body: typeof init?.body === 'string' ? init.body : '',
      });
      reached();
      if (!url.startsWith(`${base}/`)) return Promise.reject(new Error('another host'));
      const forward = () =>
        globalThis.fetch(`${started.baseUrl.href}${url.slice(base.length)}`, init);
      return has.hold === undefined ? forward() : has.hold.then(forward);
    }) as typeof globalThis.fetch;
    const synced = await syncWorld(2, { hostedFetch });
    world = synced.world;
    const [rider, other] = synced.riders;
    const token = rider!.token;
    if (has.key !== false) {
      const set = await world.call('POST', '/v1/analysis/hosted/key', {
        token,
        body: has.key ?? KEY_BODY,
      });
      expect(set.status, JSON.stringify(set.body)).toBe(200);
    }
    if (has.consent !== false) {
      await world.call('POST', '/v1/analysis/hosted/consent', {
        token,
        body: { endpoint: has.consent ?? ENDPOINT },
      });
    }
    if (has.masking !== false) {
      const put = await world.call('POST', `/v1/sync/items/masking/${MASKING_ITEM_KEY}`, {
        token,
        body: { body: JSON.stringify({ words: [RIDER_WORD], zones: [] }) },
      });
      expect(put.status, JSON.stringify(put.body)).toBe(200);
    }
    const ask = (as = token) => world!.call('POST', '/v1/analysis/hosted/test', { token: as });
    return { ask, sent, firstSent, rider: rider!, other: other!, requests: started.requests };
  }

  it('sends the two fixed sentences on the rider’s own key, and nothing of the rider’s', async () => {
    const { ask, sent, rider, requests } = await ready([{ kind: 'text', text: 'ready' }]);
    expect(await ask()).toEqual({ status: 200, body: { result: 'answered', reasoned: false } });
    expect(sent).toHaveLength(1);
    expect(sent[0]?.url).toBe(`${KEY_BODY.url}/chat/completions`);
    expect(sent[0]?.authorization).toBe(`Bearer ${MARKER_KEY}`);
    expect(requests).toHaveLength(1);
    const request = requests[0] as {
      model: string;
      max_tokens: number;
      messages: { role: string; content: unknown }[];
      tools?: unknown;
    };
    expect(request.model).toBe('a-model');
    expect(request.max_tokens).toBe(HOSTED_TEST_ANSWER_TOKENS);
    expect(request.tools).toBeUndefined();
    expect(request.messages).toEqual([
      { role: 'system', content: HOSTED_TEST_SYSTEM },
      { role: 'user', content: HOSTED_TEST_QUESTION },
    ]);
    expect(sent[0]?.body).not.toContain(rider.athleteId);
    expect(sent[0]?.body).not.toContain(RIDER_WORD);
  });

  it('returns nothing the service said', async () => {
    const said = 'the-service-said-this';
    const { ask } = await ready([{ kind: 'text', text: said }]);
    const answer = await ask();
    expect(answer.body).toEqual({ result: 'answered', reasoned: false });
    expect(JSON.stringify(answer)).not.toContain(said);
  });

  it.each([
    ['no key of the rider’s own', { key: false }],
    ['no recorded consent', { consent: false }],
    ['a consent naming another origin', { consent: 'https://other.example' }],
    ['no masking item', { masking: false }],
  ] as const)('is not-ready with %s, and sends nothing', async (_name, has) => {
    const { ask, sent } = await ready([{ kind: 'text', text: 'ready' }], has);
    expect(await ask()).toEqual({ status: 200, body: { result: 'not-ready', reasoned: false } });
    expect(sent).toEqual([]);
  });

  it.each([
    ['no recorded consent (withdrawn on another device)', { consent: false }],
    ['no key of the rider’s own', { key: false }],
  ] as const)(
    'deletes a masking list another device sent again, once refused for %s (#1251)',
    async (_name, has) => {
      const { ask, sent, rider } = await ready([{ kind: 'text', text: 'ready' }], has);
      const item = () =>
        world!.call('GET', `/v1/sync/items/masking/${MASKING_ITEM_KEY}`, { token: rider.token });
      expect((await item()).status).toBe(200);
      expect((await ask()).body).toEqual({ result: 'not-ready', reasoned: false });
      expect(sent).toEqual([]);
      expect((await item()).status).toBe(404);
    },
  );

  it('never uses another rider’s key: a rider with only a consent is not-ready', async () => {
    const { ask, sent, other } = await ready([{ kind: 'text', text: 'ready' }]);
    await world!.call('POST', '/v1/analysis/hosted/consent', {
      token: other.token,
      body: { endpoint: ENDPOINT },
    });
    await world!.call('POST', `/v1/sync/items/masking/${MASKING_ITEM_KEY}`, {
      token: other.token,
      body: { body: JSON.stringify({ words: [], zones: [] }) },
    });
    expect((await ask(other.token)).body).toEqual({ result: 'not-ready', reasoned: false });
    expect(sent).toEqual([]);
    // The control: the rider whose key it is gets an answer.
    expect((await ask()).body).toEqual({ result: 'answered', reasoned: false });
  });

  it('gives a model the rider said reasons its allowance, and says that it reasoned (#1268)', async () => {
    const { ask, requests } = await ready(
      [
        {
          kind: 'text',
          text: 'ready',
          reasoning: { field: 'reasoning_content', text: 'thinking', tokens: 40 },
        },
      ],
      { key: { ...KEY_BODY, reasoningTokens: 2_048 } },
    );
    expect((await ask()).body).toEqual({ result: 'answered', reasoned: true });
    expect((requests[0] as { max_tokens: number }).max_tokens).toBe(
      HOSTED_TEST_ANSWER_TOKENS + 2_048,
    );
  });

  it('says no-answer for a reply cut off before any answer', async () => {
    const { ask } = await ready([{ kind: 'text', text: '', finish: 'length' }]);
    expect((await ask()).body).toMatchObject({ result: 'no-answer' });
  });

  it.each([
    [401, 'refused'],
    [404, 'refused'],
    [500, 'failed'],
  ] as const)('says only %i → %s, never the service’s own words', async (status, result) => {
    const words = 'your-key-sk-123-is-wrong';
    const { ask } = await ready([
      { kind: 'status', status, body: JSON.stringify({ error: { message: words } }) },
    ]);
    const answer = await ask();
    expect(answer).toEqual({ status: 200, body: { result, reasoned: false } });
    expect(JSON.stringify(answer)).not.toContain(words);
  });

  it('refuses a rider’s seventh test in ten minutes with nothing sent, and only that rider', async () => {
    const { ask, sent, other } = await ready(
      Array.from({ length: 8 }, () => ({ kind: 'text', text: 'ready' })),
    );
    for (let n = 0; n < 6; n += 1) expect((await ask()).status).toBe(200);
    expect(sent).toHaveLength(6);
    const refused = await ask();
    expect(refused.status).toBe(429);
    expect(JSON.stringify(refused.body)).toContain('rate_limited');
    expect(sent).toHaveLength(6);
    // Per rider: another rider is not refused by this one's count (not-ready, and not 429).
    expect((await ask(other.token)).status).toBe(200);
  });

  it('allows one test in flight per rider: a second while the first waits is refused, nothing sent', async () => {
    let release: () => void = () => undefined;
    const hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { ask, sent, firstSent } = await ready([{ kind: 'text', text: 'ready' }], { hold });
    const first = ask();
    // In flight, provably: its request has reached the service, which answers
    // nothing until it is released. Until #1311 this was a 300 ms reply and a
    // 100 ms sleep, which a slow runner lost (`expected 200 to be 429`, #1308).
    await firstSent;
    const second = await ask();
    expect(second.status).toBe(429);
    release();
    expect((await first).body).toEqual({ result: 'answered', reasoned: false });
    expect(sent).toHaveLength(1);
    // Once it has finished, the next is let through.
    expect((await ask()).status).toBe(200);
  });
});

describe('the operator’s key offered to other riders (#3512, ADR 0105 D-6)', () => {
  async function sharedWorld(share: boolean) {
    const synced = await syncWorld(2, share ? { shareModelKey: true } : {});
    world = synced.world;
    const [operator, rider] = synced.riders;
    await world.freshRead((store) =>
      store.putHostedModelKey(operator!.athleteId, {
        url: 'https://operator.example/v1',
        model: 'operators',
        iv: new Uint8Array(12),
        ciphertext: new Uint8Array([1]),
        setAt: 5,
      }),
    );
    return { w: world, operator: operator!, rider: rider! };
  }

  it('shows a rider with no key of their own the service it would go to, by name, as instance-shared', async () => {
    const { w, rider } = await sharedWorld(true);
    const status = (await w.call('GET', '/v1/analysis/hosted', { token: rider.token }))
      .body as HostedStatus;
    // The service's origin only: never the operator's full URL, nor when they set it.
    expect(status.key).toEqual({
      url: 'https://operator.example',
      model: 'operators',
      setAt: 0,
      reasoningTokens: null,
      setBy: 'instance-shared',
    });
    // A key of their own takes its place.
    await w.call('POST', '/v1/analysis/hosted/key', { token: rider.token, body: KEY_BODY });
    expect(
      ((await w.call('GET', '/v1/analysis/hosted', { token: rider.token })).body as HostedStatus)
        .key?.setBy,
    ).toBe('app');
  });

  it('records a consent as given to the shared key only where the rider reads the shared key at that origin (#3991)', async () => {
    const consent = (
      w: Awaited<ReturnType<typeof sharedWorld>>['w'],
      token: string,
      endpoint: string,
    ) => w.call('POST', '/v1/analysis/hosted/consent', { token, body: { endpoint } });
    const { w, operator, rider } = await sharedWorld(true);
    expect((await consent(w, rider.token, 'https://operator.example')).status).toBe(200);
    expect(await w.freshRead((store) => store.getHostedConsent(rider.athleteId))).toMatchObject({
      origin: 'https://operator.example',
      shared: true,
    });
    // Another origin than the shared key's is not the shared key.
    await consent(w, rider.token, 'https://elsewhere.example');
    expect(
      (await w.freshRead((store) => store.getHostedConsent(rider.athleteId)))?.shared,
    ).toBeUndefined();
    // The key's holder agrees to their own key.
    await consent(w, operator.token, 'https://operator.example');
    expect(
      (await w.freshRead((store) => store.getHostedConsent(operator.athleteId)))?.shared,
    ).toBeUndefined();
    // A rider with a key of their own agrees to it, at the same service too.
    await w.call('POST', '/v1/analysis/hosted/key', {
      token: rider.token,
      body: { ...KEY_BODY, url: 'https://operator.example/v1' },
    });
    await consent(w, rider.token, 'https://operator.example');
    expect(
      (await w.freshRead((store) => store.getHostedConsent(rider.athleteId)))?.shared,
    ).toBeUndefined();
  });

  it('records no consent for the key the app showed when the instance now holds another kind: the rider removed their key on another device (#4250)', async () => {
    const { w, rider } = await sharedWorld(true);
    const consent = (key?: unknown) =>
      w.call('POST', '/v1/analysis/hosted/consent', {
        token: rider.token,
        body: { endpoint: 'https://operator.example', ...(key === undefined ? {} : { key }) },
      });
    // This device shows the rider's own key at the shared key's service.
    await w.call('POST', '/v1/analysis/hosted/key', {
      token: rider.token,
      body: { ...KEY_BODY, url: 'https://operator.example/v1' },
    });
    // On another device, the key is removed: the rider now reads the shared key.
    await w.call('DELETE', '/v1/analysis/hosted/key', { token: rider.token });
    // This device still shows the own-key words, and says so.
    const stale = await consent('own');
    expect(stale.status).toBe(200);
    expect((stale.body as HostedStatus).key?.setBy).toBe('instance-shared');
    expect((stale.body as HostedStatus).consent).toBeNull();
    expect(await w.freshRead((store) => store.getHostedConsent(rider.athleteId))).toBeUndefined();
    // Shown the shared key's words, it is the shared key's.
    expect((await consent('shared')).status).toBe(200);
    expect(await w.freshRead((store) => store.getHostedConsent(rider.athleteId))).toMatchObject({
      origin: 'https://operator.example',
      shared: true,
    });
    // A kind that is neither is refused, and changes nothing.
    const wrong = await consent('operator');
    expect(wrong.status).toBe(400);
    expect(JSON.stringify(wrong.body)).toContain('must be \\"own\\" or \\"shared\\"');
    expect(await w.freshRead((store) => store.getHostedConsent(rider.athleteId))).toMatchObject({
      shared: true,
    });
  });

  it('records no consent for their own key’s words when no key is left to read: Share mode off, the key removed on another device (#4250)', async () => {
    const { w, rider } = await sharedWorld(false);
    await w.call('POST', '/v1/analysis/hosted/key', { token: rider.token, body: KEY_BODY });
    // On another device, the key is removed: outside Share mode the rider reads no key.
    await w.call('DELETE', '/v1/analysis/hosted/key', { token: rider.token });
    const stale = await w.call('POST', '/v1/analysis/hosted/consent', {
      token: rider.token,
      body: { endpoint: 'https://models.example', key: 'own' },
    });
    expect(stale.status).toBe(200);
    expect((stale.body as HostedStatus).key).toBeNull();
    expect((stale.body as HostedStatus).consent).toBeNull();
    expect(await w.freshRead((store) => store.getHostedConsent(rider.athleteId))).toBeUndefined();
    // An app older than #4250 sends no kind, and is decided as before.
    const older = await w.call('POST', '/v1/analysis/hosted/consent', {
      token: rider.token,
      body: { endpoint: 'https://models.example' },
    });
    expect(older.status).toBe(200);
    expect(await w.freshRead((store) => store.getHostedConsent(rider.athleteId))).toMatchObject({
      origin: 'https://models.example',
    });
  });

  it('reports a consent the shared key refuses as not given, so the rider is asked again (#4071, the reviews of #3999)', async () => {
    const { w, rider } = await sharedWorld(true);
    const read = async () =>
      ((await w.call('GET', '/v1/analysis/hosted', { token: rider.token })).body as HostedStatus)
        .consent;
    // Agreed to the shared key at its origin: given.
    await w.call('POST', '/v1/analysis/hosted/consent', {
      token: rider.token,
      body: { endpoint: 'https://operator.example' },
    });
    expect(await read()).toMatchObject({ origin: 'https://operator.example' });
    // A key of their own at the same origin withdraws it (#4032): they agree
    // again, to their own key's words.
    await w.call('POST', '/v1/analysis/hosted/key', {
      token: rider.token,
      body: { ...KEY_BODY, url: 'https://operator.example/v1' },
    });
    expect(await read()).toBeNull();
    await w.call('POST', '/v1/analysis/hosted/consent', {
      token: rider.token,
      body: { endpoint: 'https://operator.example' },
    });
    expect(await read()).toMatchObject({ origin: 'https://operator.example' });
    // Removed as Share mode off removes it, which withdraws nothing: the rider
    // reads the shared key again, under a consent its use refuses.
    await w.freshRead((store) =>
      store.clearAthleteHostedKey(rider.athleteId, { at: 1, shareMode: false }),
    );
    expect(await w.freshRead((store) => store.getHostedConsent(rider.athleteId))).toMatchObject({
      origin: 'https://operator.example',
    });
    const status = (await w.call('GET', '/v1/analysis/hosted', { token: rider.token }))
      .body as HostedStatus;
    expect(status.key?.setBy).toBe('instance-shared');
    expect(status.consent).toBeNull();
    // Agreeing again, to the shared key's words, is given.
    await w.call('POST', '/v1/analysis/hosted/consent', {
      token: rider.token,
      body: { endpoint: 'https://operator.example' },
    });
    expect(await read()).toMatchObject({ origin: 'https://operator.example' });
  });

  it('withdraws a consent given to the shared key, with the masking list, when the rider stores a key of their own at the same service (#4032)', async () => {
    const { w, rider } = await sharedWorld(true);
    const put = await w.call('POST', `/v1/sync/items/masking/${MASKING_ITEM_KEY}`, {
      token: rider.token,
      body: { body: JSON.stringify({ words: ['Zennor'], zones: [] }) },
    });
    expect(put.status).toBe(200);
    await w.call('POST', '/v1/analysis/hosted/consent', {
      token: rider.token,
      body: { endpoint: 'https://operator.example' },
    });
    expect((await w.freshRead((store) => store.getHostedConsent(rider.athleteId)))?.shared).toBe(
      true,
    );
    const set = await w.call('POST', '/v1/analysis/hosted/key', {
      token: rider.token,
      body: { ...KEY_BODY, url: 'https://operator.example/v1' },
    });
    expect(set.status, JSON.stringify(set.body)).toBe(200);
    expect((set.body as HostedStatus).key?.setBy).toBe('app');
    // So the app shows the own-key consent unticked.
    expect((set.body as HostedStatus).consent).toBeNull();
    // Read back as the app and a hosted job read them.
    expect(
      ((await w.call('GET', '/v1/analysis/hosted', { token: rider.token })).body as HostedStatus)
        .consent,
    ).toBeNull();
    expect(await w.freshRead((store) => store.getHostedConsent(rider.athleteId))).toBeUndefined();
    expect(await w.freshRead((store) => readMaskingGuard(store, rider.athleteId))).toBeUndefined();
  });

  /**
   * A rider on the shared key with a consent its use refuses: one recorded
   * under the own-key words (not given to the shared key) at its origin, and
   * a masking list.
   */
  async function hiddenConsent() {
    const { w, rider } = await sharedWorld(true);
    const put = await w.call('POST', `/v1/sync/items/masking/${MASKING_ITEM_KEY}`, {
      token: rider.token,
      body: { body: JSON.stringify({ words: ['Zennor'], zones: [] }) },
    });
    expect(put.status).toBe(200);
    await w.freshRead((store) =>
      store.putHostedConsent(
        {
          athleteId: rider.athleteId,
          origin: 'https://operator.example',
          recordedAt: 9,
        },
        false,
      ),
    );
    return { w, rider };
  }

  it('never brings back a consent it hid as given when the rider stores a key of their own at its origin (#4156)', async () => {
    const { w, rider } = await hiddenConsent();
    // Straight to the key, with no read first: the key route withdraws it before the put.
    const set = await w.call('POST', '/v1/analysis/hosted/key', {
      token: rider.token,
      body: { ...KEY_BODY, url: 'https://operator.example/v1' },
    });
    expect(set.status, JSON.stringify(set.body)).toBe(200);
    expect((set.body as HostedStatus).key?.setBy).toBe('app');
    expect((set.body as HostedStatus).consent).toBeNull();
    // Read back as the app and a hosted job read them.
    const read = (await w.call('GET', '/v1/analysis/hosted', { token: rider.token }))
      .body as HostedStatus;
    expect(read.consent).toBeNull();
    expect(await w.freshRead((store) => store.getHostedConsent(rider.athleteId))).toBeUndefined();
    expect(await w.freshRead((store) => readMaskingGuard(store, rider.athleteId))).toBeUndefined();
  });

  it('withdraws a consent it hides, with the masking list, where it reads it (#4156)', async () => {
    const { w, rider } = await hiddenConsent();
    const read = (await w.call('GET', '/v1/analysis/hosted', { token: rider.token }))
      .body as HostedStatus;
    expect(read.key?.setBy).toBe('instance-shared');
    expect(read.consent).toBeNull();
    expect(await w.freshRead((store) => store.getHostedConsent(rider.athleteId))).toBeUndefined();
    expect(await w.freshRead((store) => readMaskingGuard(store, rider.athleteId))).toBeUndefined();
    // So a key of their own at its origin finds nothing to keep.
    await w.call('POST', '/v1/analysis/hosted/key', {
      token: rider.token,
      body: { ...KEY_BODY, url: 'https://operator.example/v1' },
    });
    expect(
      ((await w.call('GET', '/v1/analysis/hosted', { token: rider.token })).body as HostedStatus)
        .consent,
    ).toBeNull();
  });

  it('stores no key while the consent it hid cannot be withdrawn, and still reads it as not given (#4156)', async () => {
    const { w, rider } = await hiddenConsent();
    const database = openDatabase(w.path);
    try {
      database.exec(
        `CREATE TRIGGER refuse_consent_delete BEFORE DELETE ON athlete_hosted_consent
         BEGIN SELECT RAISE(ABORT, 'refused'); END`,
      );
    } finally {
      database.close();
    }
    // A read goes on: the consent is still shown as not given.
    const read = await w.call('GET', '/v1/analysis/hosted', { token: rider.token });
    expect(read.status).toBe(200);
    expect((read.body as HostedStatus).consent).toBeNull();
    // A key at its origin would keep it, so none is stored.
    const set = await w.call('POST', '/v1/analysis/hosted/key', {
      token: rider.token,
      body: { ...KEY_BODY, url: 'https://operator.example/v1' },
    });
    expect(set.status).not.toBe(200);
    expect(
      await w.freshRead((store) => store.getAthleteHostedKey(rider.athleteId)),
    ).toBeUndefined();
    expect(
      ((await w.call('GET', '/v1/analysis/hosted', { token: rider.token })).body as HostedStatus)
        .consent,
    ).toBeNull();
  });

  it('withdraws a hidden consent with its list or not at all, and again on the next read when the list delete failed (#4213)', async () => {
    const { w, rider } = await hiddenConsent();
    const trigger = (sql: string) => {
      const database = openDatabase(w.path);
      try {
        database.exec(sql);
      } finally {
        database.close();
      }
    };
    trigger(
      `CREATE TRIGGER refuse_masking_delete BEFORE DELETE ON sync_item
       WHEN old.kind = 'masking' BEGIN SELECT RAISE(ABORT, 'refused'); END`,
    );
    const read = async () => {
      const answer = await w.call('GET', '/v1/analysis/hosted', { token: rider.token });
      expect(answer.status).toBe(200);
      return (answer.body as HostedStatus).consent;
    };
    // The list cannot go, so the consent stays too: shown as not given.
    expect(await read()).toBeNull();
    expect(await w.freshRead((store) => store.getHostedConsent(rider.athleteId))).toMatchObject({
      origin: 'https://operator.example',
    });
    expect(await w.freshRead((store) => readMaskingGuard(store, rider.athleteId))).toBeDefined();
    // The next read withdraws both.
    trigger('DROP TRIGGER refuse_masking_delete');
    expect(await read()).toBeNull();
    expect(await w.freshRead((store) => store.getHostedConsent(rider.athleteId))).toBeUndefined();
    expect(await w.freshRead((store) => readMaskingGuard(store, rider.athleteId))).toBeUndefined();
  });

  it('answers a consent the shared key refuses 200 with consent null, and keeps neither it nor the list (#4213)', async () => {
    const { w, rider } = await hiddenConsent();
    const recorded = await w.call('POST', '/v1/analysis/hosted/consent', {
      token: rider.token,
      body: { endpoint: 'https://elsewhere.example' },
    });
    expect(recorded.status).toBe(200);
    expect((recorded.body as HostedStatus).key?.setBy).toBe('instance-shared');
    expect((recorded.body as HostedStatus).consent).toBeNull();
    expect(await w.freshRead((store) => store.getHostedConsent(rider.athleteId))).toBeUndefined();
    expect(await w.freshRead((store) => readMaskingGuard(store, rider.athleteId))).toBeUndefined();
  });

  it('reads a consent given to the shared key at an old origin as not given (#4106)', async () => {
    const { w, rider } = await sharedWorld(true);
    // Left by a consent write that raced the operator's change of service.
    await writeHostedConsentRow(w.path, {
      athleteId: rider.athleteId,
      origin: 'https://old-operator.example',
      recordedAt: 9,
      shared: true,
    });
    const read = (await w.call('GET', '/v1/analysis/hosted', { token: rider.token }))
      .body as HostedStatus;
    expect(read.key?.setBy).toBe('instance-shared');
    expect(read.consent).toBeNull();
    expect(await w.freshRead((store) => store.getHostedConsent(rider.athleteId))).toBeUndefined();
  });

  it('never counts two origins it cannot read as one (#4106)', async () => {
    const { w, rider } = await sharedWorld(true);
    // Neither is an `https:` origin: each is no hosted origin at all.
    await w.freshRead(async (store) => {
      await store.putHostedModelKey((await store.getHostedModelKey())!.athleteId, {
        url: 'http://operator.example/v1',
        model: 'operators',
        iv: new Uint8Array(12),
        ciphertext: new Uint8Array([1]),
        setAt: 6,
      });
    });
    // As given (#4250): the store's own decision would never match an http: origin.
    await writeHostedConsentRow(w.path, {
      athleteId: rider.athleteId,
      origin: 'http://operator.example',
      recordedAt: 9,
      shared: true,
    });
    const read = (await w.call('GET', '/v1/analysis/hosted', { token: rider.token }))
      .body as HostedStatus;
    expect(read.key?.setBy).toBe('instance-shared');
    expect(read.consent).toBeNull();
  });

  it('records no consent as the shared key’s where Share mode is off (#3991)', async () => {
    const { w, rider } = await sharedWorld(false);
    await w.call('POST', '/v1/analysis/hosted/consent', {
      token: rider.token,
      body: { endpoint: 'https://operator.example' },
    });
    expect(await w.freshRead((store) => store.getHostedConsent(rider.athleteId))).toMatchObject({
      origin: 'https://operator.example',
    });
    expect(
      (await w.freshRead((store) => store.getHostedConsent(rider.athleteId)))?.shared,
    ).toBeUndefined();
  });

  it('shows another rider nothing of the operator’s key where Share mode is off', async () => {
    const { w, rider } = await sharedWorld(false);
    expect(
      ((await w.call('GET', '/v1/analysis/hosted', { token: rider.token })).body as HostedStatus)
        .key,
    ).toBeNull();
  });

  it('never carries a consent given to the rider’s own key over to the shared key: removing it withdraws the consent and the list (the Fable review of #3979)', async () => {
    const { w, rider } = await sharedWorld(true);
    // The rider's own key at the operator's own service, their consent to it, and their list.
    await w.call('POST', '/v1/analysis/hosted/key', {
      token: rider.token,
      body: { ...KEY_BODY, url: 'https://operator.example/v1' },
    });
    const put = await w.call('POST', `/v1/sync/items/masking/${MASKING_ITEM_KEY}`, {
      token: rider.token,
      body: { body: JSON.stringify({ words: ['Zennor'], zones: [] }) },
    });
    expect(put.status).toBe(200);
    await w.call('POST', '/v1/analysis/hosted/consent', {
      token: rider.token,
      body: { endpoint: 'https://operator.example' },
    });
    const cleared = (await w.call('DELETE', '/v1/analysis/hosted/key', { token: rider.token }))
      .body as HostedStatus;
    expect(cleared.key?.setBy).toBe('instance-shared');
    expect(cleared.consent).toBeNull();
    // Read back as a later read and a hosted job read them.
    expect(
      ((await w.call('GET', '/v1/analysis/hosted', { token: rider.token })).body as HostedStatus)
        .consent,
    ).toBeNull();
    expect(await w.freshRead((store) => store.getHostedConsent(rider.athleteId))).toBeUndefined();
    expect(await w.freshRead((store) => readMaskingGuard(store, rider.athleteId))).toBeUndefined();
  });

  it('withdraws nothing when the rider had no key of their own to remove: their consent to the shared key and their list stay (the review of #3979)', async () => {
    const { w, rider } = await sharedWorld(true);
    const put = await w.call('POST', `/v1/sync/items/masking/${MASKING_ITEM_KEY}`, {
      token: rider.token,
      body: { body: JSON.stringify({ words: ['Zennor'], zones: [] }) },
    });
    expect(put.status).toBe(200);
    await w.call('POST', '/v1/analysis/hosted/consent', {
      token: rider.token,
      body: { endpoint: 'https://operator.example' },
    });
    const cleared = (await w.call('DELETE', '/v1/analysis/hosted/key', { token: rider.token }))
      .body as HostedStatus;
    expect(cleared.key?.setBy).toBe('instance-shared');
    expect(cleared.consent?.origin).toBe('https://operator.example');
    expect((await w.freshRead((store) => store.getHostedConsent(rider.athleteId)))?.origin).toBe(
      'https://operator.example',
    );
    expect(
      await w.freshRead((store) => readMaskingGuard(store, rider.athleteId)),
    ).not.toBeUndefined();
  });

  it('keeps the consent of a rider whose removed key leaves nothing shared to fall back to (Share mode off)', async () => {
    const { w, rider } = await sharedWorld(false);
    await w.call('POST', '/v1/analysis/hosted/key', {
      token: rider.token,
      body: { ...KEY_BODY, url: 'https://operator.example/v1' },
    });
    await w.call('POST', '/v1/analysis/hosted/consent', {
      token: rider.token,
      body: { endpoint: 'https://operator.example' },
    });
    const cleared = (await w.call('DELETE', '/v1/analysis/hosted/key', { token: rider.token }))
      .body as HostedStatus;
    expect(cleared.key).toBeNull();
    expect(cleared.consent?.origin).toBe('https://operator.example');
  });

  it('never sends the test question on the shared key, even with a consent naming it', async () => {
    const { w, rider } = await sharedWorld(true);
    await w.call('POST', '/v1/analysis/hosted/consent', {
      token: rider.token,
      body: { endpoint: 'https://operator.example' },
    });
    expect(await w.call('POST', '/v1/analysis/hosted/test', { token: rider.token })).toEqual({
      status: 200,
      body: { result: 'not-ready', reasoned: false },
    });
  });

  it('turns the test question away on the shared key before it reaches for a key, so it spends none of the rider’s tests (the Fable review of #3979)', async () => {
    const { w, rider } = await sharedWorld(true);
    await w.call('POST', '/v1/analysis/hosted/consent', {
      token: rider.token,
      body: { endpoint: 'https://operator.example' },
    });
    // More asks than the limit allows: each one stops at the guard, so none is counted.
    for (let n = 0; n <= DEFAULT_HOSTED_TESTS.limit; n += 1) {
      expect(await w.call('POST', '/v1/analysis/hosted/test', { token: rider.token })).toEqual({
        status: 200,
        body: { result: 'not-ready', reasoned: false },
      });
    }
  });
});
