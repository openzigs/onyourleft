// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **A lapsed sign-in is renewed with the device key** (#4514), end to end:
 * the real instance port and sealed transport against the REAL instance
 * router, with both clocks moved past the session's 30 days, and every claim
 * read back through a sealed route — `GET /v1/auth/session`, as the Instance
 * screen reads it.
 *
 * And what is NOT renewed: a revoked key, a deleted account and a suspended
 * one each end at the instance no longer accepting this device's sign-in
 * (`signed-out`), after ONE sign-in, never one per call.
 */

import { toHex, unixSeconds } from '@onyourleft/domain';
import { ensureDeviceSigningKey } from '@onyourleft/store';
import {
  createStoreHarness,
  type PersistentStore,
  type StoreHarness,
} from '@onyourleft/store/testing';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { ensureLocalAthlete, LOCAL_ATHLETE } from '../local-athlete';
import {
  createInstancePort,
  heldSealedSession,
  INSTANCE_SESSION_STORAGE_KEY,
  type InstanceStorage,
} from './instance-port';
import type { InstanceSend } from './instance-transport';
import { INSTANCE_ACCOUNT_STORAGE_KEY } from './sign-in';
import { LOADED_LOCALLY } from './testing';

interface Caller {
  readonly athleteId: string;
}

interface IdentityInstance {
  readonly instance: { handler(request: Request): Promise<Response> };
  readonly clock: { ms: number };
  readonly identity: {
    signIn(statement: unknown, fields: unknown, address?: string | null): Promise<unknown>;
    authenticate(authorization: string | null): Promise<Caller | undefined>;
    revokeDevice(caller: Caller, publicKey: string, recoveryCode: unknown): Promise<unknown>;
  };
  readonly instanceKeys: {
    show(): Promise<{ readonly card: string }>;
    maintain(): Promise<unknown>;
  };
  freshRead<T>(
    read: (store: {
      anyAthlete(): Promise<boolean>;
      eraseAthlete(athleteId: string): Promise<unknown>;
      moderate(action: Record<string, unknown>): Promise<unknown>;
    }) => Promise<T>,
  ): Promise<T>;
  close(): Promise<void>;
}

interface IdentityTesting {
  readonly TEST_ORIGIN: string;
  startIdentityInstance(options?: { registration?: string }): Promise<IdentityInstance>;
}

const INSTANCE = (path: string): string =>
  new URL(`../../../instance/src/${path}`, import.meta.url).href;
const NOW = unixSeconds(1_790_000_000);
/** Past the instance's `SESSION_LIFETIME_SECONDS`, 30 days. */
const PAST_THE_LIFETIME_MS = 31 * 24 * 60 * 60 * 1000;
const CHALLENGE = 'POST /v1/auth/challenge';

let testing: IdentityTesting;
const worlds: IdentityInstance[] = [];
const harnesses: StoreHarness[] = [];

beforeAll(async () => {
  testing = (await import(
    /* @vite-ignore */ INSTANCE('auth/identity-testing.ts')
  )) as IdentityTesting;
});

afterEach(async () => {
  vi.restoreAllMocks();
  for (const world of worlds.splice(0)) await world.close();
  for (const harness of harnesses.splice(0)) await harness.destroy();
});

function mapStorage(): InstanceStorage {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => void map.set(key, value),
    removeItem: (key) => void map.delete(key),
    get length() {
      return map.size;
    },
    key: (index) => [...map.keys()][index] ?? null,
  };
}

/** An instance that registers riders at once, and a device signed in to it with its card. */
async function signedIn() {
  const w = await testing.startIdentityInstance({ registration: 'open' });
  worlds.push(w);
  /** Every request the device sent, and the status the instance answered on the wire. */
  const seen: string[] = [];
  /**
   * What stands between: when set, it answers the challenge, or one sealed
   * request, in the instance's place. A sealed answer it gives is used once.
   */
  const edge: {
    challenge?: (() => Response) | undefined;
    sealed?: (() => Response) | undefined;
  } = {};
  const send: InstanceSend = async (url, init) => {
    const path = new URL(url).pathname;
    const forged = path === '/v1/sealed' ? edge.sealed : undefined;
    edge.sealed = path === '/v1/sealed' ? undefined : edge.sealed;
    const answer =
      path === '/v1/auth/challenge' && edge.challenge !== undefined
        ? edge.challenge()
        : forged !== undefined
          ? forged()
          : await w.instance.handler(new Request(url, init));
    seen.push(`${init.method ?? 'GET'} ${new URL(url).pathname} ${answer.status}`);
    return answer;
  };
  const harness = createStoreHarness();
  harnesses.push(harness);
  let open: PersistentStore | undefined;
  await harness.write((store) => {
    open = store;
    return ensureLocalAthlete(store, NOW);
  });
  const store = (): PersistentStore => open as PersistentStore;
  const device = { ms: NOW * 1000 };
  const sealing = {
    storage: mapStorage(),
    loadedFrom: LOADED_LOCALLY,
    signingKey: () => ensureDeviceSigningKey(store(), LOCAL_ATHLETE, { now: () => NOW }),
    send,
    now: () => device.ms,
  };
  const instance = createInstancePort({
    ...sealing,
    ensureLocalAthlete: () => ensureLocalAthlete(store(), NOW),
  });
  const card = (await w.instanceKeys.show()).card;
  const connected = await instance.connect(testing.TEST_ORIGIN, 'Anna', card);
  expect(connected).toMatchObject({ kind: 'connected' });
  const recoveryCodes = connected.kind === 'connected' ? (connected.recoveryCodes ?? []) : [];
  const athleteId = (
    JSON.parse(sealing.storage.getItem(INSTANCE_ACCOUNT_STORAGE_KEY) ?? '{}') as {
      instanceAthleteId: string;
    }
  ).instanceAthleteId;
  const held = () =>
    JSON.parse(sealing.storage.getItem(INSTANCE_SESSION_STORAGE_KEY) ?? 'null') as {
      origin: string;
      token: string;
      expiresAt?: number;
    } | null;
  /** Both clocks, moved together, and the instance's keys kept current as a running one keeps them. */
  const later = async (ms: number) => {
    device.ms += ms;
    w.clock.ms += ms;
    await w.instanceKeys.maintain();
  };
  const challenges = (from = 0) => seen.slice(from).filter((each) => each.startsWith(CHALLENGE));
  return {
    w,
    edge,
    seen,
    sealing,
    instance,
    athleteId,
    recoveryCodes,
    held,
    later,
    challenges,
    publicKey: async () => toHex((await sealing.signingKey()).publicKey),
  };
}

/** One sealed call as a port makes it: `GET /v1/auth/session`, sealed, with the session's token. */
async function ask(session: ReturnType<typeof heldSealedSession>): Promise<number | string> {
  const held = await session();
  if (held.kind === 'closed') return held.why;
  return (await held.sealed.call('GET', '/v1/auth/session', { token: held.token })).status;
}

describe('a sign-in past its 30 days is renewed with the device key (#4514)', () => {
  it('keeps the expiry the instance answered at sign-in', async () => {
    const { held, w } = await signedIn();
    expect(held()?.expiresAt).toBe(Math.floor(w.clock.ms / 1000) + 30 * 24 * 60 * 60);
  });

  it('renews before it sends a token whose kept expiry has passed, and reads back connected', async () => {
    const { instance, held, later, seen, challenges, sealing } = await signedIn();
    const before = held();
    await later(PAST_THE_LIFETIME_MS);
    const from = seen.length;
    expect(await instance.current()).toMatchObject({ kind: 'connected', displayName: 'Anna' });
    expect(challenges(from)).toHaveLength(1);
    // The dead token was never sent: nothing was refused.
    expect(seen.slice(from).filter((each) => each.endsWith(' 401'))).toEqual([]);
    const after = held();
    expect(after?.token).not.toBe(before?.token);
    expect(after?.expiresAt).toBe(
      Math.floor((NOW * 1000 + PAST_THE_LIFETIME_MS) / 1000) + 30 * 86_400,
    );
    // Another port's sealed session reads with the renewed sign-in, and renews nothing more.
    expect(await ask(heldSealedSession(sealing))).toBe(200);
    expect(challenges(from)).toHaveLength(1);
  });

  it('renews a sign-in a build before #4514 kept with no expiry, once the instance refuses it', async () => {
    const { instance, held, later, seen, challenges, sealing } = await signedIn();
    const before = held();
    sealing.storage.setItem(
      INSTANCE_SESSION_STORAGE_KEY,
      JSON.stringify({ origin: before?.origin, token: before?.token }),
    );
    await later(PAST_THE_LIFETIME_MS);
    const from = seen.length;
    expect(await ask(heldSealedSession(sealing))).toBe(200);
    // Refused once, signed in again once, the ended session signed out — it
    // has ended, so that is refused too — and the call sent once more. The
    // sign-out is not awaited by the call, so it is waited for here.
    await vi.waitFor(() =>
      expect(seen.slice(from).filter((each) => each.endsWith(' 401'))).toHaveLength(2),
    );
    expect(challenges(from)).toHaveLength(1);
    expect(held()?.token).not.toBe(before?.token);
    expect(held()?.expiresAt).toEqual(expect.any(Number));
    expect(await instance.current()).toMatchObject({ kind: 'connected', displayName: 'Anna' });
  });

  it('sends the renewed token on every later call through the same held session', async () => {
    const { later, seen, challenges, sealing } = await signedIn();
    await later(PAST_THE_LIFETIME_MS);
    const from = seen.length;
    // One session opened and held across calls, as a sync holds it.
    const session = await heldSealedSession(sealing)();
    if (session.kind === 'closed') throw new Error(session.text);
    const read = async () =>
      (await session.sealed.call('GET', '/v1/auth/session', { token: session.token })).status;
    expect([await read(), await read(), await read()]).toEqual([200, 200, 200]);
    expect(challenges(from)).toHaveLength(1);
    // The dead token is never sent: nothing is refused on the wire.
    expect(seen.slice(from).filter((each) => each.endsWith(' 401'))).toEqual([]);
  });

  it('shares one renewal between calls that find the sign-in lapsed at once', async () => {
    const { later, seen, challenges, sealing } = await signedIn();
    await later(PAST_THE_LIFETIME_MS);
    const from = seen.length;
    const session = heldSealedSession(sealing);
    expect(await Promise.all([ask(session), ask(session), ask(session)])).toEqual([200, 200, 200]);
    expect(challenges(from)).toHaveLength(1);
  });

  it('sends nothing Connect does not: the same statement, no name, and `renew` (#4514)', async () => {
    const { w, later, instance } = await signedIn();
    const spy = vi.spyOn(w.identity, 'signIn');
    // Connect with no name typed, as the control: what a sign-in sends at least.
    const card = (await w.instanceKeys.show()).card;
    expect(await instance.connect(testing.TEST_ORIGIN, '', card)).toMatchObject({
      kind: 'connected',
    });
    await later(PAST_THE_LIFETIME_MS);
    expect(await instance.current()).toMatchObject({ kind: 'connected' });
    expect(spy).toHaveBeenCalledTimes(2);
    const [connect, renewal] = spy.mock.calls.map(([statement]) =>
      Object.keys(statement as Record<string, unknown>).sort(),
    );
    expect(renewal).toEqual([...(connect ?? []), 'renew'].sort());
    expect(renewal).not.toContain('displayName');
    expect((spy.mock.calls[1]?.[0] as { renew?: unknown }).renew).toBe(true);
  });
});

describe('a lapsed sign-in renewed for a file and a stream too (#4514)', () => {
  /** A device whose sign-in lapsed with no expiry kept, so only the refusal says so. */
  async function lapsed() {
    const setup = await signedIn();
    const held = setup.held();
    setup.sealing.storage.setItem(
      INSTANCE_SESSION_STORAGE_KEY,
      JSON.stringify({ origin: held?.origin, token: held?.token }),
    );
    await setup.later(PAST_THE_LIFETIME_MS);
    const session = await heldSealedSession(setup.sealing)();
    if (session.kind === 'closed') throw new Error(session.text);
    return { ...setup, session };
  }

  it('reads a file with the renewed sign-in: the instance’s own answer, not a refusal', async () => {
    const { session, challenges } = await lapsed();
    const answer = await session.sealed.bytes(`/v1/sync/files/${'a'.repeat(64)}`, {
      token: session.token,
    });
    expect(answer.status).toBe(404);
    expect(challenges()).toHaveLength(2);
  });

  it('opens a stream with the renewed sign-in: the instance’s own answer, not a refusal', async () => {
    const { session, challenges } = await lapsed();
    const result = await session.sealed.stream(`/v1/analysis/jobs/${'b'.repeat(32)}/events`, {
      token: session.token,
      onEvent: () => undefined,
    });
    // This world runs no analysis engine: its own answer, past the session.
    expect(result.refused?.status).toBe(503);
    expect(challenges()).toHaveLength(2);
  });
});

describe('a session refused `unauthenticated` though it had not ended (#4514)', () => {
  it('is renewed, and the session it replaced is signed out: one session open, not two', async () => {
    const { w, edge, held, sealing, challenges } = await signedIn();
    const before = held()?.token ?? '';
    expect(await w.identity.authenticate(`Bearer ${before}`)).toBeDefined();
    // Sealed step 1 answers this in plaintext, so it need not come from the instance.
    edge.sealed = () => Response.json({ error: { code: 'unauthenticated' } }, { status: 401 });
    expect(await ask(heldSealedSession(sealing))).toBe(200);
    expect(challenges()).toHaveLength(2);
    expect(held()?.token).not.toBe(before);
    // The sign-out is not awaited by the call, so it is waited for here.
    await vi.waitFor(async () =>
      expect(await w.identity.authenticate(`Bearer ${before}`)).toBeUndefined(),
    );
    expect(await w.identity.authenticate(`Bearer ${held()?.token ?? ''}`)).toBeDefined();
  });

  it('a file refused with another code than `unauthenticated` renews nothing', async () => {
    const { edge, sealing, challenges } = await signedIn();
    const session = await heldSealedSession(sealing)();
    if (session.kind === 'closed') throw new Error(session.text);
    edge.sealed = () => Response.json({ error: { code: 'forbidden' } }, { status: 401 });
    const answer = await session.sealed.bytes(`/v1/sync/files/${'a'.repeat(64)}`, {
      token: session.token,
    });
    expect(answer.status).toBe(401);
    expect(challenges()).toHaveLength(1);
  });
});

describe('a renewal that meets no answer (#4514)', () => {
  it('is not remembered as refused: the screen says unreachable, and the next read renews', async () => {
    const { instance, later, edge, challenges } = await signedIn();
    await later(PAST_THE_LIFETIME_MS);
    edge.challenge = () => Response.json({ error: { code: 'rate_limited' } }, { status: 429 });
    expect(await instance.current()).toMatchObject({ kind: 'unreachable' });
    edge.challenge = undefined;
    expect(await instance.current()).toMatchObject({ kind: 'connected', displayName: 'Anna' });
    expect(challenges()).toHaveLength(3);
  });
});

describe('a renewal refused with a code that does not end the sign-in (#4514)', () => {
  it.each(['challenge_expired', 'stale_request'])(
    '`%s` is not remembered: the screen says unreachable, and the next read renews',
    async (code) => {
      const { instance, later, edge, challenges } = await signedIn();
      await later(PAST_THE_LIFETIME_MS);
      edge.challenge = () => Response.json({ error: { code } }, { status: 400 });
      expect(await instance.current()).toMatchObject({ kind: 'unreachable' });
      edge.challenge = undefined;
      expect(await instance.current()).toMatchObject({ kind: 'connected', displayName: 'Anna' });
      expect(challenges()).toHaveLength(3);
    },
  );
});

describe('a refusal that does not come from the sealed sign-in (#4514)', () => {
  it.each(['key_revoked', 'account_suspended'])(
    '`%s` answering the plaintext challenge is not remembered: unreachable, and the next read renews',
    async (code) => {
      const { instance, later, edge, challenges } = await signedIn();
      await later(PAST_THE_LIFETIME_MS);
      edge.challenge = () => Response.json({ error: { code } }, { status: 403 });
      expect(await instance.current()).toMatchObject({ kind: 'unreachable' });
      edge.challenge = undefined;
      expect(await instance.current()).toMatchObject({ kind: 'connected', displayName: 'Anna' });
      expect(challenges()).toHaveLength(3);
    },
  );
});

describe('a renewal answered with the token it renews (#4514)', () => {
  it('renewed nothing: the call answers its refusal once, and nothing is kept or sent again', async () => {
    const { w, held, later, seen, sealing } = await signedIn();
    const before = held();
    sealing.storage.setItem(
      INSTANCE_SESSION_STORAGE_KEY,
      JSON.stringify({ origin: before?.origin, token: before?.token }),
    );
    await later(PAST_THE_LIFETIME_MS);
    const signIn = w.identity.signIn.bind(w.identity);
    vi.spyOn(w.identity, 'signIn').mockImplementation(async (...args) => {
      const answer = (await signIn(...args)) as { ok: boolean; value?: Record<string, unknown> };
      return answer.ok
        ? { ...answer, value: { ...answer.value, sessionToken: before?.token } }
        : answer;
    });
    const from = seen.length;
    expect(await ask(heldSealedSession(sealing))).toBe(401);
    expect(await ask(heldSealedSession(sealing))).toBe(401);
    // Each call: refused once, and not sent again with the same token.
    expect(seen.slice(from).filter((each) => each.endsWith(' 401'))).toHaveLength(2);
    expect(held()).toEqual({ origin: before?.origin, token: before?.token });
  });
});

describe('disconnecting a lapsed sign-in (#4514)', () => {
  it('signs nobody in again only to sign out', async () => {
    const { instance, later, seen, challenges, sealing } = await signedIn();
    const held = JSON.parse(sealing.storage.getItem(INSTANCE_SESSION_STORAGE_KEY) ?? '{}') as {
      origin: string;
      token: string;
    };
    // As a build before #4514 kept it: no expiry, so only the refusal says it lapsed.
    sealing.storage.setItem(
      INSTANCE_SESSION_STORAGE_KEY,
      JSON.stringify({ origin: held.origin, token: held.token }),
    );
    await later(PAST_THE_LIFETIME_MS);
    const from = seen.length;
    await instance.disconnect();
    expect(challenges(from)).toEqual([]);
    expect(await instance.current()).toEqual({ kind: 'not-connected' });
  });
});

describe('a sign-in the instance refuses to renew ends at signed-out, after ONE try (#4514)', () => {
  /** Two reads of the Instance screen and a port's call, the sign-ins they cost, and the refusal. */
  async function twice(setup: Awaited<ReturnType<typeof signedIn>>, code: string) {
    const spy = vi.spyOn(setup.w.identity, 'signIn');
    const from = setup.seen.length;
    expect(await setup.instance.current()).toMatchObject({ kind: 'signed-out' });
    expect(setup.challenges(from)).toHaveLength(1);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(await spy.mock.results[0]?.value).toMatchObject({ ok: false, code });
    expect(await setup.instance.current()).toMatchObject({ kind: 'signed-out' });
    expect(await ask(heldSealedSession(setup.sealing))).toBe(401);
    expect(setup.challenges(from)).toHaveLength(1);
    expect(spy).toHaveBeenCalledTimes(1);
  }

  it('a revoked key: refused `key_revoked`, and the sign-in kept for the screen to name', async () => {
    const setup = await signedIn();
    const token = setup.held()?.token ?? '';
    const caller = await setup.w.identity.authenticate(`Bearer ${token}`);
    expect(
      await setup.w.identity.revokeDevice(
        caller ?? never(),
        await setup.publicKey(),
        setup.recoveryCodes[0],
      ),
    ).toMatchObject({ ok: true });
    await setup.later(PAST_THE_LIFETIME_MS);
    await twice(setup, 'key_revoked');
    expect(setup.held()?.token).toBe(token);
  });

  it('a deleted account: refused, and no new account registered in its place', async () => {
    const setup = await signedIn();
    await setup.w.freshRead((store) => store.eraseAthlete(setup.athleteId));
    await setup.later(PAST_THE_LIFETIME_MS);
    await twice(setup, 'unauthenticated');
    expect(await setup.w.freshRead((store) => store.anyAthlete())).toBe(false);
  });

  it('a suspended account: refused `account_suspended`', async () => {
    const setup = await signedIn();
    await setup.w.freshRead((store) =>
      store.moderate({
        action: 'suspend',
        actorAthleteId: setup.athleteId,
        targetAthleteId: setup.athleteId,
        reportId: null,
        reason: 'A test of renewal.',
        at: Math.floor(setup.w.clock.ms / 1000),
      }),
    );
    await setup.later(PAST_THE_LIFETIME_MS);
    await twice(setup, 'account_suspended');
  });
});

function never(): never {
  throw new Error('expected a value');
}
