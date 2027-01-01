// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The device's half of ADR 0109 D-5 (#3913): which suite a sealed call uses,
 * the mark and the three things that set it, the probe and what counts as its
 * answer, "probes only" kept across a restart, the back-off and the rider's
 * tap, the tripwire's recovery (D-3 item 9), and a pre-build instance reached
 * after one probe (D-3 item 10) — through the real instance where one can
 * answer, and a recorded pre-build answer where none can.
 */

import { readFileSync } from 'node:fs';

import {
  decodeFrame,
  fromBase64url,
  fromHex,
  openSealedRequest,
  parseSealedEnvelope,
  sealedReplyWriter,
  unixSeconds,
  unpad,
  type HpkePrimitives,
  type SealedInstanceKey,
} from '@onyourleft/domain';
import {
  ensureDeviceSigningKey,
  webCryptoHpkePrimitives,
  webXWingEncapsulator,
} from '@onyourleft/store';
import {
  createStoreHarness,
  type PersistentStore,
  type StoreHarness,
} from '@onyourleft/store/testing';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';

import { ensureLocalAthlete, LOCAL_ATHLETE } from '../local-athlete';
import { APP_VERSION } from './app-version';
import {
  HYBRID_STATE_STORAGE_KEY,
  PROBE_BACKOFF,
  ProbeBackoff,
  ProbeBackoffs,
  readHybridState,
  writeHybridState,
} from './hybrid-sealing';
import { createInstancePort, heldSealedSession, type InstanceStorage } from './instance-port';
import {
  createInstanceClock,
  InstanceUnreachableError,
  sealedInstance,
  type InstanceSend,
} from './instance-transport';
import { INSTANCE_ACCOUNT_STORAGE_KEY } from './sign-in';
import { LOADED_LOCALLY } from './testing';

/** The instance's test world, imported by URL as `sealed-keys-kept.test.ts` does. */
interface World {
  readonly instance: { handler(request: Request): Promise<Response> };
  readonly instanceKeys: {
    show(): Promise<{ readonly card: string }>;
    rotate(options?: { readonly hybrid?: boolean }): Promise<{ readonly serial: number }>;
  };
  readonly sealed: {
    readonly versions: {
      numbers(): { classical: Map<string, number>; probes: Map<string, number> };
    };
  };
  close(): Promise<void>;
}
interface IdentityTesting {
  readonly TEST_ORIGIN: string;
  startIdentityInstance(): Promise<World>;
}
const INSTANCE = (path: string): string =>
  new URL(`../../../instance/src/${path}`, import.meta.url).href;
const NOW = unixSeconds(1_790_000_000);

let testing: IdentityTesting;
const worlds: World[] = [];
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

function mapStorage(): InstanceStorage & { readonly map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => void map.set(key, value),
    removeItem: (key) => void map.delete(key),
    get length() {
      return map.size;
    },
    key: (index) => [...map.keys()][index] ?? null,
  };
}

/** What a request on the wire was: its path, the envelope's `v`, and whether it had a session. */
interface Seen {
  readonly path: string;
  readonly v?: number;
  readonly enc?: string;
  readonly authorization: boolean;
}

type Edge = (path: string, request: Request, forward: () => Promise<Response>) => Promise<Response>;

async function world() {
  const w = await testing.startIdentityInstance();
  worlds.push(w);
  const seen: Seen[] = [];
  const edge: { rewrite?: Edge | undefined } = {};
  const send: InstanceSend = async (url, init) => {
    const path = new URL(url).pathname;
    const body =
      typeof init.body === 'string' ? (JSON.parse(init.body) as { v?: number; enc?: string }) : {};
    const headers = new Headers(init.headers);
    seen.push({
      path,
      ...(body.v === undefined ? {} : { v: body.v }),
      ...(body.enc === undefined ? {} : { enc: body.enc }),
      authorization: headers.has('authorization'),
    });
    const forward = () => w.instance.handler(new Request(url, init));
    return edge.rewrite === undefined
      ? forward()
      : edge.rewrite(path, new Request(url, init), forward);
  };
  return { w, send, seen, edge };
}

/** A device connected to `w` with `card`, and one sealed call as a port makes it. */
async function device(send: InstanceSend, w: World, card?: string, storage = mapStorage()) {
  const harness = createStoreHarness();
  harnesses.push(harness);
  let open: PersistentStore | undefined;
  await harness.write((store) => {
    open = store;
    return ensureLocalAthlete(store, NOW);
  });
  const store = (): PersistentStore => open as PersistentStore;
  const sealing = {
    storage,
    loadedFrom: LOADED_LOCALLY,
    signingKey: () => ensureDeviceSigningKey(store(), LOCAL_ATHLETE, { now: () => NOW }),
    send,
    now: () => NOW * 1000,
  };
  const port = createInstancePort({
    ...sealing,
    ensureLocalAthlete: () => ensureLocalAthlete(store(), NOW),
  });
  const connected = await port.connect(
    testing.TEST_ORIGIN,
    'Anna',
    card ?? (await w.instanceKeys.show()).card,
  );
  expect(connected).toMatchObject({ kind: 'connected' });
  /** One sealed call, through a session made as an app restart would make it. */
  const ask = async (): Promise<number | string> => {
    const held = await heldSealedSession(sealing)();
    if (held.kind === 'closed') return held.why;
    try {
      return (await held.sealed.call('GET', '/v1/auth/session', { token: held.token })).status;
    } catch (error) {
      if (error instanceof InstanceUnreachableError) return error.why;
      throw error;
    }
  };
  /** One session, kept: its calls share one transport and one back-off. */
  const session = async () => {
    const held = await heldSealedSession(sealing)();
    return async (): Promise<number | string> => {
      if (held.kind === 'closed') return held.why;
      try {
        return (await held.sealed.call('GET', '/v1/auth/session', { token: held.token })).status;
      } catch (error) {
        if (error instanceof InstanceUnreachableError) return error.why;
        throw error;
      }
    };
  };
  /**
   * One port's sealed sessions, one per call as the app opens them (#3935):
   * a new transport each time, and the port's kit — its kept judgement of the
   * keys and its back-offs — shared by all of them.
   */
  const portSessions = () => {
    const open = heldSealedSession(sealing);
    return async (): Promise<number | string> => {
      const held = await open();
      if (held.kind === 'closed') return held.why;
      try {
        return (await held.sealed.call('GET', '/v1/auth/session', { token: held.token })).status;
      } catch (error) {
        if (error instanceof InstanceUnreachableError) return error.why;
        throw error;
      }
    };
  };
  return {
    port,
    storage,
    ask,
    session,
    portSessions,
    state: () => readHybridState(storage, testing.TEST_ORIGIN),
  };
}

const sealedPosts = (seen: readonly Seen[], from = 0) =>
  seen.slice(from).filter((each) => each.path === '/v1/sealed');

describe('an unmarked pin: the probe first — #3913, ADR 0109 D-5', () => {
  it('probes once, sessionless, then seals v: 1, and does not probe again for the same serial', async () => {
    const { w, send, seen } = await world();
    const rider = await device(send, w);
    // The sign-in itself was probed for: a negative answer for this serial is kept.
    expect(rider.state()).toMatchObject({ hybridRequired: false, probesOnly: false });
    expect(rider.state().negativeSerial).toBeGreaterThan(0);
    const probe = sealedPosts(seen)[0];
    expect(probe).toMatchObject({ v: 1, authorization: false });
    const from = seen.length;
    expect(await rider.ask()).toBe(200);
    expect(await rider.ask()).toBe(200);
    expect(sealedPosts(seen, from)).toHaveLength(2);
    expect(sealedPosts(seen, from).every((each) => each.v === 1)).toBe(true);
  });

  it('a negative answer holds only for its serial: a higher classical serial is probed again', async () => {
    const { w, send, seen } = await world();
    const rider = await device(send, w);
    const held = rider.state().negativeSerial ?? 0;
    // The answer recorded for a LOWER serial: as if the instance had rotated since.
    writeHybridState(rider.storage, testing.TEST_ORIGIN, { negativeSerial: held - 1 });
    const from = seen.length;
    expect(await rider.ask()).toBe(200);
    // Probe, then the request.
    expect(sealedPosts(seen, from)).toHaveLength(2);
    expect(rider.state().negativeSerial).toBe(held);
  });

  it('learns the mark from the probe once the instance holds a hybrid key, and seals v: 2 from then on', async () => {
    const { w, send, seen } = await world();
    const rider = await device(send, w);
    await w.instanceKeys.rotate({ hybrid: true });
    // A higher serial now: the device probes, is answered with the mark, reads the keys, seals v: 2.
    writeHybridState(rider.storage, testing.TEST_ORIGIN, { negativeSerial: undefined });
    const from = seen.length;
    expect(await rider.ask()).toBe(200);
    expect(rider.state().hybridRequired).toBe(true);
    expect(sealedPosts(seen, from).at(-1)?.v).toBe(2);
    const after = seen.length;
    expect(await rider.ask()).toBe(200);
    expect(sealedPosts(seen, after)).toEqual([expect.objectContaining({ v: 2 })]);
  });

  it('takes the mark from inside the probe’s ciphertext even when the body does not say hybrid: true', async () => {
    const { w, send, edge } = await world();
    const rider = await device(send, w);
    await w.instanceKeys.rotate({ hybrid: true });
    writeHybridState(rider.storage, testing.TEST_ORIGIN, { negativeSerial: undefined });
    // The edge strips the hybrid statements (so no key shows the mark) and
    // forwards the probe twice, returning the second answer: a sealed
    // `replayed`, whose body says nothing of hybrid but whose header is marked.
    let probes = 0;
    edge.rewrite = async (path, _request, forward) => {
      const answer = await forward();
      if (path === '/v1/instance/keys') {
        const body = (await answer.json()) as { statements: { statement: { purpose: string } }[] };
        body.statements = body.statements.filter(
          (each) => each.statement.purpose === 'oyl-instance-key-v1',
        );
        return Response.json(body);
      }
      if (path !== '/v1/sealed' || probes > 0) return answer;
      probes += 1;
      return forward();
    };
    const held = await rider.session();
    // Marked, and no hybrid key trusted: nothing is sent, and no negative answer is kept.
    expect(await held()).toBe('no-hybrid-key');
    expect(rider.state()).toMatchObject({ hybridRequired: true, negativeSerial: undefined });
  });

  it('counts a probe’s answer only from a SEALED reply: a plaintext one is no answer, and the back-off holds', async () => {
    const { w, send, seen, edge } = await world();
    const rider = await device(send, w);
    writeHybridState(rider.storage, testing.TEST_ORIGIN, { probesOnly: true });
    edge.rewrite = (path, _request, forward) =>
      path === '/v1/sealed'
        ? Promise.resolve(Response.json({ hybrid: false, serial: 1 }, { status: 503 }))
        : forward();
    const from = seen.length;
    const held = await rider.session();
    expect(await held()).toBe('waiting-for-instance');
    expect(rider.state().probesOnly).toBe(true);
    // Only the probe went: no real request after a probe with no readable reply.
    expect(sealedPosts(seen, from)).toHaveLength(1);
    // And while the back-off says wait, the same session sends nothing at all.
    expect(await held()).toBe('waiting-for-instance');
    expect(sealedPosts(seen, from)).toHaveLength(1);
  });
});

describe('a device marked mid-session — #3935', () => {
  it('reads the keys once for the hybrid key, and keeps that judgement for the sign-in after', async () => {
    const { w, send, seen } = await world();
    const rider = await device(send, w);
    const call = rider.portSessions();
    const keyReads = (from: number) =>
      seen.slice(from).filter((each) => each.path === '/v1/instance/keys').length;
    expect(await call()).toBe(200);
    // The instance makes its hybrid key; the next answer to the kept key carries the mark.
    await w.instanceKeys.rotate({ hybrid: true });
    expect(await call()).toBe(200);
    expect(rider.state().hybridRequired).toBe(true);
    // Marked, and the kept judgement holds no hybrid key: the keys are read for it.
    let from = seen.length;
    expect(await call()).toBe(200);
    expect(sealedPosts(seen, from)).toEqual([expect.objectContaining({ v: 2 })]);
    expect(keyReads(from)).toBe(1);
    // And never again for this sign-in: the port keeps what that read judged.
    from = seen.length;
    expect(await call()).toBe(200);
    expect(await call()).toBe(200);
    expect(sealedPosts(seen, from)).toEqual([
      expect.objectContaining({ v: 2 }),
      expect.objectContaining({ v: 2 }),
    ]);
    expect(keyReads(from)).toBe(0);
  });
});

describe('"probes only" — #3913, ADR 0109 D-5 limit 2', () => {
  it('follows a real request that got no readable sealed reply, and survives an app restart', async () => {
    const { w, send, seen, edge } = await world();
    const rider = await device(send, w);
    edge.rewrite = (path, _request, forward) =>
      path === '/v1/sealed'
        ? Promise.resolve(new Response('bad gateway', { status: 502 }))
        : forward();
    expect(await rider.ask()).toBe(502);
    expect(rider.state().probesOnly).toBe(true);
    expect(rider.storage.map.get(HYBRID_STATE_STORAGE_KEY)).toContain('"p":true');
    edge.rewrite = undefined;
    // A restart: a new session over the same storage. It probes before anything else.
    const from = seen.length;
    expect(await rider.ask()).toBe(200);
    expect(sealedPosts(seen, from)).toHaveLength(2);
    expect(rider.state().probesOnly).toBe(false);
  });

  it('also follows a reply padded past the answer limit: too large is no readable reply either', async () => {
    const { w, send, edge } = await world();
    const rider = await device(send, w);
    expect(rider.state()).toMatchObject({ probesOnly: false });
    edge.rewrite = (path, _request, forward) =>
      path === '/v1/sealed'
        ? Promise.resolve(Response.json({ padding: 'x'.repeat(1_100_000) }, { status: 200 }))
        : forward();
    expect(await rider.ask()).toBe('too-large');
    expect(rider.state().probesOnly).toBe(true);
  });

  it('a plaintext sealed_version_refused sends the device back to the probe, once — never "update the app"', async () => {
    const { w, send, seen, edge } = await world();
    const rider = await device(send, w);
    let forged = false;
    edge.rewrite = (path, _request, forward) => {
      if (path === '/v1/sealed' && !forged) {
        forged = true;
        return Promise.resolve(
          Response.json(
            { error: { code: 'sealed_version_refused', message: 'x' } },
            { status: 403 },
          ),
        );
      }
      return forward();
    };
    const from = seen.length;
    expect(await rider.ask()).toBe(200);
    // The session's keys read, the forged refusal, then the keys read again,
    // the probe, and the request sent again.
    expect(seen.slice(from).map((each) => each.path)).toEqual([
      '/v1/instance/keys',
      '/v1/sealed',
      '/v1/instance/keys',
      '/v1/sealed',
      '/v1/sealed',
    ]);
  });
});

describe('the mark — #3913, ADR 0109 D-5', () => {
  it('is set by a flagged card before anything is sent: the sign-in itself is v: 2, with no probe', async () => {
    const { w, send, seen } = await world();
    await w.instanceKeys.rotate({ hybrid: true });
    const card = (await w.instanceKeys.show()).card;
    expect(card.endsWith('-hybrid')).toBe(true);
    const rider = await device(send, w, card);
    expect(rider.state().hybridRequired).toBe(true);
    expect(sealedPosts(seen).every((each) => each.v === 2)).toBe(true);
  });

  it('a flagged card closes the edge’s window: hybrid statements stripped, the sign-in sends nothing sealed v: 1', async () => {
    const { w, send, seen, edge } = await world();
    await w.instanceKeys.rotate({ hybrid: true });
    const card = (await w.instanceKeys.show()).card;
    edge.rewrite = async (path, _request, forward) => {
      const answer = await forward();
      if (path !== '/v1/instance/keys') return answer;
      const body = (await answer.json()) as { statements: { statement: { purpose: string } }[] };
      body.statements = body.statements.filter(
        (each) => each.statement.purpose === 'oyl-instance-key-v1',
      );
      return Response.json(body);
    };
    const storage = mapStorage();
    const harness = createStoreHarness();
    harnesses.push(harness);
    let open: PersistentStore | undefined;
    await harness.write((store) => {
      open = store;
      return ensureLocalAthlete(store, NOW);
    });
    const port = createInstancePort({
      storage,
      loadedFrom: LOADED_LOCALLY,
      signingKey: () =>
        ensureDeviceSigningKey(open as PersistentStore, LOCAL_ATHLETE, { now: () => NOW }),
      send,
      now: () => NOW * 1000,
      ensureLocalAthlete: () => ensureLocalAthlete(open as PersistentStore, NOW),
    });
    const outcome = await port.connect(testing.TEST_ORIGIN, 'Anna', card);
    expect(outcome.kind).not.toBe('connected');
    expect(sealedPosts(seen).filter((each) => each.v === 1)).toEqual([]);
    expect(readHybridState(storage, testing.TEST_ORIGIN).hybridRequired).toBe(true);
  });

  it('is set by a verified hybrid statement even when no hybrid key is trusted (D-5 source 2)', async () => {
    const { w, send, edge } = await world();
    const rider = await device(send, w);
    const keysUrl = `${testing.TEST_ORIGIN}/v1/instance/keys`;
    const served = async () => w.instance.handler(new Request(keysUrl));
    await w.instanceKeys.rotate({ hybrid: true });
    const old = await (await served()).text();
    await w.instanceKeys.rotate({ hybrid: true });
    // The device now holds trust at the newest serial, and then loses the mark.
    await rider.port.keys();
    rider.storage.removeItem(HYBRID_STATE_STORAGE_KEY);
    expect(rider.state().hybridRequired).toBe(false);
    // The edge replays the older, validly signed statements: older than the record.
    edge.rewrite = async (path, _request, forward) =>
      path === '/v1/instance/keys'
        ? new Response(old, { headers: { 'content-type': 'application/json' } })
        : forward();
    await rider.port.keys();
    expect(rider.state().hybridRequired).toBe(true);
  });

  it('never seals v: 1 once held: with the hybrid statements stripped, nothing is sent', async () => {
    const { w, send, seen, edge } = await world();
    await w.instanceKeys.rotate({ hybrid: true });
    const rider = await device(send, w, (await w.instanceKeys.show()).card);
    edge.rewrite = async (path, _request, forward) => {
      const answer = await forward();
      if (path !== '/v1/instance/keys') return answer;
      const body = (await answer.json()) as { statements: { statement: { purpose: string } }[] };
      body.statements = body.statements.filter(
        (each) => each.statement.purpose === 'oyl-instance-key-v1',
      );
      return Response.json(body);
    };
    const from = seen.length;
    expect(await rider.ask()).toBe('no-hybrid-key');
    expect(sealedPosts(seen, from)).toEqual([]);
  });

  it('is never cleared by a write that says otherwise, and survives a re-pin of the same origin', () => {
    const storage = mapStorage();
    writeHybridState(storage, testing.TEST_ORIGIN, { hybridRequired: true });
    writeHybridState(storage, testing.TEST_ORIGIN, { hybridRequired: false, probesOnly: true });
    expect(readHybridState(storage, testing.TEST_ORIGIN).hybridRequired).toBe(true);
  });

  it('a lost mark comes back through the tripwire (D-3 item 9), and the next request is v: 2', async () => {
    const { w, send, seen, edge } = await world();
    const rider = await device(send, w);
    const classicalSerial = rider.state().negativeSerial;
    // The pin as a backup holds it: the account, its key trust at serial S.
    const backedUp = rider.storage.map.get(INSTANCE_ACCOUNT_STORAGE_KEY);
    // The instance rotates to S+1 and makes its hybrid key there; the device
    // seals v: 2 once, so its key is on the tripwire's record.
    await w.instanceKeys.rotate({ hybrid: true });
    writeHybridState(rider.storage, testing.TEST_ORIGIN, { hybridRequired: true });
    expect(await rider.ask()).toBe(200);
    // A restore loses the mark: the pin holds the negative answer for S, and an
    // edge serves serial S's last classical statement and nothing newer.
    rider.storage.removeItem(HYBRID_STATE_STORAGE_KEY);
    if (backedUp !== undefined) rider.storage.setItem(INSTANCE_ACCOUNT_STORAGE_KEY, backedUp);
    writeHybridState(rider.storage, testing.TEST_ORIGIN, { negativeSerial: classicalSerial });
    edge.rewrite = async (path, _request, forward) => {
      const answer = await forward();
      if (path !== '/v1/instance/keys') return answer;
      const body = (await answer.json()) as {
        statements: { statement: { serial: number; purpose: string } }[];
      };
      body.statements = body.statements.filter(
        (each) =>
          each.statement.purpose === 'oyl-instance-key-v1' &&
          each.statement.serial === classicalSerial,
      );
      return Response.json(body);
    };
    const from = seen.length;
    expect(await rider.ask()).toBe(403);
    expect(sealedPosts(seen, from)).toEqual([expect.objectContaining({ v: 1 })]);
    // The sealed `sealed_downgrade_refused` carried the mark.
    expect(rider.state().hybridRequired).toBe(true);
    edge.rewrite = undefined;
    const after = seen.length;
    expect(await rider.ask()).toBe(200);
    expect(sealedPosts(seen, after)).toEqual([expect.objectContaining({ v: 2 })]);
  });
});

describe('every sealed request carries the app’s version — #3913, ADR 0109 D-7', () => {
  it('in its frame header, which the instance counts', async () => {
    const { w, send } = await world();
    const rider = await device(send, w);
    expect(await rider.ask()).toBe(200);
    expect(APP_VERSION).toBeDefined();
    const numbers = w.sealed.versions.numbers();
    expect(numbers.probes.get(APP_VERSION ?? '')).toBeGreaterThanOrEqual(1);
    expect(numbers.classical.get(APP_VERSION ?? '')).toBeGreaterThanOrEqual(1);
    expect(numbers.classical.get('older')).toBeUndefined();
  });
});

// --- A pre-build instance (ADR 0109 D-3 item 10) ------------------------------

interface PreBuildFixture {
  readonly instanceOrigin: string;
  readonly instanceKeyId: string;
  readonly instancePublicKey: string;
  readonly instancePrivateKey: string;
  readonly serial: number;
  readonly ephemeralPrivateKey: string;
  readonly ephemeralPublicKey: string;
  readonly reply: unknown;
}
const FIXTURE = JSON.parse(
  readFileSync(new URL('./fixtures/pre-build-probe-reply.json', import.meta.url), 'utf8'),
) as PreBuildFixture;

const PKCS8_X25519 = fromHex('302e020100300506032b656e04220420', 'the prefix');
async function x25519Private(hex: string) {
  const raw = fromHex(hex, 'a private key', 32);
  const pkcs8 = new Uint8Array(PKCS8_X25519.length + 32);
  pkcs8.set(PKCS8_X25519, 0);
  pkcs8.set(raw, PKCS8_X25519.length);
  return crypto.subtle.importKey('pkcs8', pkcs8, { name: 'X25519' }, false, ['deriveBits']);
}

describe('a pre-build instance — #3913, ADR 0109 D-3 item 10', () => {
  it('its sealed `unauthenticated` to the probe is a negative answer for that serial: one probe, then v: 1, and no probe again', async () => {
    const instanceKey: SealedInstanceKey = {
      keyId: FIXTURE.instanceKeyId,
      publicKey: fromHex(FIXTURE.instancePublicKey, 'the instance key', 32),
      serial: FIXTURE.serial,
    };
    const instancePrivate = await x25519Private(FIXTURE.instancePrivateKey);
    // The probe's encapsulation is the recorded one: the fixture's reply opens under it.
    let fixed = true;
    const ephemeral = {
      publicKey: fromHex(FIXTURE.ephemeralPublicKey, 'the ephemeral key', 32),
      privateKey: await x25519Private(FIXTURE.ephemeralPrivateKey),
    };
    const primitives: HpkePrimitives<unknown> = {
      ...webCryptoHpkePrimitives,
      generateX25519KeyPair: () => {
        if (!fixed) return webCryptoHpkePrimitives.generateX25519KeyPair();
        fixed = false;
        return Promise.resolve(ephemeral);
      },
    };
    const storage = mapStorage();
    const paths: string[] = [];
    // The instance's side: the recorded answer to the probe, then today's
    // reply to each request, opened with the recording's own instance key.
    const send: InstanceSend = async (_url, init) => {
      const envelope = parseSealedEnvelope(
        JSON.parse(typeof init.body === 'string' ? init.body : '{}') as Record<string, unknown>,
      );
      if (envelope === undefined) throw new Error('not an envelope');
      if (paths.length === 0) {
        paths.push('(probe, answered from the recording)');
        return Response.json(FIXTURE.reply);
      }
      const binding = {
        instanceOrigin: FIXTURE.instanceOrigin,
        keyId: envelope.keyId,
        tokenSha256: null,
      };
      const opened = await openSealedRequest(
        webCryptoHpkePrimitives,
        { publicKey: instanceKey.publicKey, privateKey: instancePrivate },
        envelope,
        binding,
      );
      const { header } = decodeFrame(unpad(opened.padded));
      paths.push(String(header.path));
      const writer = await sealedReplyWriter(webCryptoHpkePrimitives, opened.context, binding);
      return Response.json(await writer.reply(204, '', new Uint8Array(0)));
    };
    const sealed = sealedInstance(
      FIXTURE.instanceOrigin,
      {
        instanceKey,
        signingKey: null,
        primitives,
        sha256: async (bytes) =>
          new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array(bytes))),
        clock: createInstanceClock(),
        hybrid: {
          xwing: webXWingEncapsulator,
          storage,
          backoff: new ProbeBackoff(() => 0.5),
          refresh: () => Promise.resolve({}),
        },
      },
      send,
    );
    expect((await sealed.call('POST', '/v1/auth/recover/email', { body: {} })).status).toBe(204);
    expect(readHybridState(storage, FIXTURE.instanceOrigin)).toEqual({
      hybridRequired: false,
      negativeSerial: FIXTURE.serial,
      probesOnly: false,
    });
    expect((await sealed.call('POST', '/v1/auth/recover/email', { body: {} })).status).toBe(204);
    expect(paths).toEqual([
      '(probe, answered from the recording)',
      '/v1/auth/recover/email',
      '/v1/auth/recover/email',
    ]);
    // The recorded reply really is the pre-build dispatch's sealed refusal.
    expect(fromBase64url((FIXTURE.reply as { nonce: string }).nonce)).toHaveLength(16);
  });

  it('keeps its two private keys marked as test-only keys, beside the keys themselves (#3935)', () => {
    const raw = JSON.parse(
      readFileSync(new URL('./fixtures/pre-build-probe-reply.json', import.meta.url), 'utf8'),
    ) as { provenance: { testOnlyKeys?: unknown } } & Record<string, unknown>;
    expect(raw.provenance.testOnlyKeys).toMatch(/test keys made for this recording/);
    const notes = readFileSync(
      new URL('./fixtures/pre-build-probe-reply.md', import.meta.url),
      'utf8',
    );
    expect(notes).toMatch(/private keys in it are test keys/);
    // The only private keys in it are the two it names.
    expect(Object.keys(raw).filter((key) => /private/i.test(key))).toEqual([
      'instancePrivateKey',
      'ephemeralPrivateKey',
    ]);
  });
});

describe('the back-off and the rider’s tap — #3913, ADR 0109 D-5 limit 3', () => {
  it('is kept per origin, not per port: one instance’s silence does not hold back another’s probe (#3935)', () => {
    const backoffs = new ProbeBackoffs(() => 0.5);
    const silent = backoffs.for('https://a.example');
    silent.failed(0);
    expect(backoffs.for('https://a.example')).toBe(silent);
    expect(backoffs.for('https://a.example').mayProbe(1)).toBe(false);
    expect(backoffs.for('https://b.example').mayProbe(1)).toBe(true);
    expect(backoffs.for('https://b.example').waiting).toBe(false);
  });

  it('doubles from 2 s to a 5-minute cap, with jitter between half and all of each wait', () => {
    const low = new ProbeBackoff(() => 0);
    const high = new ProbeBackoff(() => 1);
    for (let failure = 1; failure <= 10; failure += 1) {
      low.failed(0);
      high.failed(0);
      const full = Math.min(PROBE_BACKOFF.capMs, PROBE_BACKOFF.baseMs * 2 ** (failure - 1));
      expect(low.nextAt).toBe(full / 2);
      expect(high.nextAt).toBe(full);
    }
    expect(high.mayProbe(PROBE_BACKOFF.capMs - 1)).toBe(false);
    expect(high.mayProbe(PROBE_BACKOFF.capMs)).toBe(true);
  });

  it('lets a tap send one probe at once and restart the back-off, but not twice within ten seconds', () => {
    const backoff = new ProbeBackoff(() => 1);
    backoff.failed(0);
    backoff.failed(0);
    expect(backoff.mayProbe(1)).toBe(false);
    expect(backoff.retryNow(1)).toBe(true);
    expect(backoff.mayProbe(1)).toBe(true);
    expect(backoff.waiting).toBe(false);
    backoff.failed(1);
    expect(backoff.retryNow(1 + PROBE_BACKOFF.manualMinimumMs - 1)).toBe(false);
    expect(backoff.mayProbe(2)).toBe(false);
    expect(backoff.retryNow(1 + PROBE_BACKOFF.manualMinimumMs)).toBe(true);
  });

  it('sends each probe with a fresh enc, and none while the back-off says wait', async () => {
    const { w, send, seen, edge } = await world();
    const rider = await device(send, w);
    writeHybridState(rider.storage, testing.TEST_ORIGIN, { probesOnly: true });
    edge.rewrite = (path, _request, forward) =>
      path === '/v1/sealed' ? Promise.resolve(new Response('', { status: 502 })) : forward();
    const from = seen.length;
    expect(await rider.ask()).toBe('waiting-for-instance');
    // A new session (as a restart) has its own back-off: it probes once more, with a new enc.
    expect(await rider.ask()).toBe('waiting-for-instance');
    const probes = sealedPosts(seen, from);
    expect(probes).toHaveLength(2);
    expect(probes[0]?.enc).not.toBe(probes[1]?.enc);
    // The port's tap: once, then refused for ten seconds.
    expect(await rider.port.probeNow?.()).toBe('sent');
    expect(rider.port.probeWaiting?.()).toBeDefined();
    const before = seen.length;
    expect(await rider.port.probeNow?.()).toBe('too-soon');
    expect(sealedPosts(seen, before)).toEqual([]);
  });
});
