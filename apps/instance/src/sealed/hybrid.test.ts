// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * `POST /v1/sealed`'s X-Wing suite (#3913, ADR 0109 D-4, D-5, D-7), through
 * the real listener: `v: 2` opened with the hybrid key, the in-ciphertext mark
 * in every sealed answer (errors and stream events included), the probe, the
 * tripwire, the early-refuse setting, and the day's counts by app version.
 */

import { afterEach, describe, expect, it } from 'vitest';

import {
  parseSealedEnvelope,
  SEALED_PROBE_PATH,
  sealedRequestAad,
  setupXWingRecipient,
  utf8Encode,
  type SealedInstanceKey,
} from '@onyourleft/domain';

import { instanceHpkePrimitives, instanceXWing } from '../auth/crypto.ts';

import {
  startIdentityInstance,
  testDevice,
  type IdentityInstance,
  type TestDevice,
} from '../auth/identity-testing.ts';
import {
  answerTo,
  currentHybridKey,
  currentKey,
  frames,
  openFrames,
  sealedCall,
  sealFor,
  sendEnvelope,
  testRoutes,
  type Counter,
} from './sealed-testing.ts';

let world: IdentityInstance | undefined;
afterEach(async () => {
  await world?.close();
  world = undefined;
});

const COUNT = { method: 'POST', path: '/v1/test/count' } as const;
const PROBE = { method: 'POST', path: SEALED_PROBE_PATH, signer: null } as const;

async function start(
  options: Parameters<typeof startIdentityInstance>[0] = {},
): Promise<{ w: IdentityInstance; counter: Counter }> {
  const counter: Counter = { runs: 0 };
  world = await startIdentityInstance({ routes: testRoutes(counter), ...options });
  return { w: world, counter };
}

/** The operator's `instance-key rotate --hybrid`: phase 1's way to a first hybrid key. */
async function withHybridKey(w: IdentityInstance): Promise<void> {
  await w.instanceKeys.rotate({ hybrid: true });
}

async function rider(w: IdentityInstance): Promise<{ device: TestDevice; token: string }> {
  const device = await testDevice();
  const signed = await w.signIn(device);
  return { device, token: signed.body.sessionToken as string };
}

describe('the X-Wing suite on `/v1/sealed` — #3913, ADR 0109 D-5', () => {
  it('opens a v: 2 request with the hybrid key, runs it, and answers v: 2 with the mark inside', async () => {
    const { w, counter } = await start();
    await withHybridKey(w);
    const a = await rider(w);
    const key = await currentHybridKey(w);
    const sealed = await sealFor(w, {
      ...COUNT,
      token: a.token,
      signer: a.device.signingKey,
      instanceKey: key,
    });
    expect(sealed.envelope.v).toBe(2);
    const response = await sendEnvelope(w.url, sealed.envelope, a.token);
    const raw = (await response.clone().json()) as { v: number };
    expect(raw.v).toBe(2);
    const answer = await answerTo(sealed, response);
    expect(answer.reply?.status).toBe(204);
    expect(answer.reply?.hybridRequired).toBe(true);
    expect(counter.runs).toBe(1);
  });

  it('carries no mark from an instance that holds no hybrid key', async () => {
    const { w } = await start();
    const a = await rider(w);
    const answer = await sealedCall(w, { ...COUNT, token: a.token, signer: a.device.signingKey });
    expect(answer.reply?.status).toBe(204);
    expect(answer.reply?.hybridRequired).toBe(false);
  });

  it('puts the mark in a sealed ERROR reply and in every stream event', async () => {
    const { w } = await start();
    await withHybridKey(w);
    const a = await rider(w);
    // A sealed refusal: `unauthenticated` for a sessionless request to a session route.
    const refused = await sealedCall(w, { ...COUNT, signer: null });
    expect(refused.reply?.status).toBe(401);
    expect(refused.reply?.hybridRequired).toBe(true);
    // A classical request still opens, and its answer carries the mark too.
    const sealed = await sealFor(w, {
      method: 'GET',
      path: '/v1/test/stream',
      token: a.token,
      signer: a.device.signingKey,
    });
    const { events } = await openFrames(
      sealed,
      frames(await (await sendEnvelope(w.url, sealed.envelope, a.token)).text()),
    );
    expect(events.length).toBeGreaterThan(1);
    expect(events.every((event) => event.hybridRequired)).toBe(true);
  });

  it('refuses a v: 2 envelope under the classical key id, and a v: 1 under the hybrid one, as `instance_key_unknown`', async () => {
    const { w } = await start();
    await withHybridKey(w);
    const a = await rider(w);
    const classical = await currentKey(w);
    const hybrid = await currentHybridKey(w);
    const v2 = await sealFor(w, {
      ...COUNT,
      token: a.token,
      signer: a.device.signingKey,
      instanceKey: hybrid,
    });
    const wrongV2 = { ...v2.envelope, keyId: classical.keyId };
    const refusedV2 = await sendEnvelope(w.url, wrongV2, a.token);
    expect(refusedV2.status).toBe(400);
    expect(await refusedV2.json()).toMatchObject({ error: { code: 'instance_key_unknown' } });
    const v1 = await sealFor(w, { ...COUNT, token: a.token, signer: a.device.signingKey });
    const wrongV1 = { ...v1.envelope, keyId: hybrid.keyId };
    const answer = await answerTo(v1, await sendEnvelope(w.url, wrongV1, a.token));
    expect(answer.status).toBe(400);
    expect(answer.body).toMatchObject({ error: { code: 'instance_key_unknown' } });
  });
});

describe('the v: 2 envelope’s HPKE info — #3913, ADR 0109 D-1', () => {
  it('is "oyl-sealed-v2", written out here rather than read from the code under test', async () => {
    const { w } = await start();
    await withHybridKey(w);
    const key = await currentHybridKey(w);
    const sealed = await sealFor(w, { ...COUNT, signer: null, instanceKey: key });
    const envelope = parseSealedEnvelope({ ...sealed.envelope });
    const pair = await w.instanceKeys.hybridKey(key.keyId);
    if (envelope === undefined || pair === undefined) throw new Error('no envelope or key');
    const context = await setupXWingRecipient(
      instanceHpkePrimitives,
      instanceXWing,
      pair.privateKey,
      envelope.enc,
      utf8Encode('oyl-sealed-v2'),
    );
    const padded = await context.open(
      sealedRequestAad({ instanceOrigin: w.identity.origin, keyId: key.keyId, tokenSha256: null }),
      envelope.ct,
    );
    expect(padded.length).toBeGreaterThan(0);
  });
});

describe('the sealed probe — #3913, ADR 0109 D-5', () => {
  it('answers, sealed, { hybrid: false, serial } before a hybrid key, and runs no route', async () => {
    const { w, counter } = await start();
    const key = await currentKey(w);
    const served = await w.instanceKeys.served();
    const serial = served.statements.find((each) => each.statement.keyId === key.keyId)?.statement
      .serial;
    const answer = await sealedCall(w, { ...PROBE, appVersion: '1.0.0' });
    expect(answer.reply?.status).toBe(200);
    expect(answer.body).toEqual({ hybrid: false, serial });
    expect(answer.reply?.hybridRequired).toBe(false);
    expect(counter.runs).toBe(0);
  });

  it('answers { hybrid: true } with the mark once a hybrid key is held, at the new classical serial', async () => {
    const { w } = await start();
    const before = await currentKey(w);
    await withHybridKey(w);
    const after = await currentKey(w);
    expect(after.keyId).not.toBe(before.keyId);
    const answer = await sealedCall(w, PROBE);
    expect(answer.body).toMatchObject({ hybrid: true });
    expect(answer.reply?.hybridRequired).toBe(true);
  });

  it('is not served by the plaintext route table', async () => {
    const { w } = await start();
    const response = await fetch(`${w.url}${SEALED_PROBE_PATH}`, { method: 'POST' });
    expect(response.status).toBe(404);
  });

  it('refuses a probe with a session, a body or a signature, sealed `validation_failed`', async () => {
    const { w } = await start();
    const a = await rider(w);
    for (const options of [
      { ...PROBE, token: a.token },
      { ...PROBE, body: { x: 1 } },
      { ...PROBE, signer: a.device.signingKey },
      { ...PROBE, method: 'GET' },
    ]) {
      const answer = await sealedCall(w, options);
      expect(answer.reply?.status).toBe(400);
      expect(answer.body).toMatchObject({ error: { code: 'validation_failed' } });
    }
  });

  it('holds the probe to the 120 s rule and the replay record', async () => {
    const { w } = await start();
    const stale = await sealedCall(w, {
      ...PROBE,
      issuedAt: Math.floor(w.clock.ms / 1000) - 121,
    });
    expect(stale.body).toMatchObject({ error: { code: 'stale_request' } });
    const sealed = await sealFor(w, PROBE);
    await sendEnvelope(w.url, sealed.envelope);
    const again = await answerTo(sealed, await sendEnvelope(w.url, sealed.envelope));
    expect(again.body).toMatchObject({ error: { code: 'replayed' } });
  });

  it('counts probes apart from v: 1 requests, by a version that passes the grammar', async () => {
    const { w } = await start();
    const a = await rider(w);
    // The world's own sign-in was a v: 1 request with no version: counted `older`.
    const before = Object.fromEntries(w.sealed.versions.numbers().classical);
    expect(before).toEqual({ older: before.older });
    await sealedCall(w, { ...PROBE, appVersion: '1.2.3' });
    await sealedCall(w, { ...PROBE, appVersion: '01.2.3' });
    await sealedCall(w, {
      ...COUNT,
      token: a.token,
      signer: a.device.signingKey,
      appVersion: '1.2.3',
    });
    await sealedCall(w, { ...COUNT, token: a.token, signer: a.device.signingKey });
    const numbers = w.sealed.versions.numbers();
    expect(Object.fromEntries(numbers.probes)).toEqual({ '1.2.3': 1, other: 1 });
    expect(Object.fromEntries(numbers.classical)).toEqual({
      '1.2.3': 1,
      older: (before.older ?? 0) + 1,
    });
  });
});

describe('the tripwire — #3913, ADR 0109 D-5', () => {
  async function marked(w: IdentityInstance, key: SealedInstanceKey) {
    const a = await rider(w);
    const v2 = await sealedCall(w, {
      ...COUNT,
      token: a.token,
      signer: a.device.signingKey,
      instanceKey: key,
    });
    expect(v2.reply?.status).toBe(204);
    return a;
  }

  it('refuses v: 1 from a device key that sealed v: 2, sealed `sealed_downgrade_refused` with the mark, and runs nothing', async () => {
    const { w, counter } = await start();
    await withHybridKey(w);
    const a = await marked(w, await currentHybridKey(w));
    const runs = counter.runs;
    const downgrade = await sealedCall(w, {
      ...COUNT,
      token: a.token,
      signer: a.device.signingKey,
    });
    expect(downgrade.status).toBe(200);
    expect(downgrade.reply?.status).toBe(403);
    expect(downgrade.body).toMatchObject({ error: { code: 'sealed_downgrade_refused' } });
    expect(downgrade.reply?.hybridRequired).toBe(true);
    expect(counter.runs).toBe(runs);
  });

  it('records nothing for a v: 2 request refused as stale, which never ran (#3935)', async () => {
    const { w, counter } = await start();
    await withHybridKey(w);
    const a = await rider(w);
    const stale = await sealedCall(w, {
      ...COUNT,
      token: a.token,
      signer: a.device.signingKey,
      instanceKey: await currentHybridKey(w),
      issuedAt: Math.floor(w.clock.ms / 1000) - 600,
    });
    expect(stale.body).toMatchObject({ error: { code: 'stale_request' } });
    expect(counter.runs).toBe(0);
    expect(await w.freshRead((store) => store.sealedHybridBefore(a.device.publicKey))).toBe(false);
    const classical = await sealedCall(w, {
      ...COUNT,
      token: a.token,
      signer: a.device.signingKey,
    });
    expect(classical.reply?.status).toBe(204);
  });

  it('lets another device that never sealed v: 2 go on with v: 1', async () => {
    const { w } = await start();
    await withHybridKey(w);
    await marked(w, await currentHybridKey(w));
    const b = await rider(w);
    const classical = await sealedCall(w, {
      ...COUNT,
      token: b.token,
      signer: b.device.signingKey,
    });
    expect(classical.reply?.status).toBe(204);
  });
});

describe('the early-refuse setting — #3913, ADR 0109 D-7', () => {
  it('serves v: 1 until the hybrid key is held, and refuses it from then on (#3935, "make the key first")', async () => {
    const { w, counter } = await start({ refuseClassical: true });
    const a = await rider(w);
    // Before the first maintenance pass has made the key: no `v: 2` key to
    // send anything to, so refusing `v: 1` would refuse every sealed request.
    expect(await w.instanceKeys.holdsHybridKey()).toBe(false);
    const served = await sealedCall(w, { ...COUNT, token: a.token, signer: a.device.signingKey });
    expect(served.reply?.status).toBe(204);
    expect(counter.runs).toBe(1);
    await withHybridKey(w);
    const refused = await sealedCall(w, { ...COUNT, token: a.token, signer: a.device.signingKey });
    expect(refused.status).toBe(403);
    expect(refused.body).toMatchObject({ error: { code: 'sealed_version_refused' } });
    expect(counter.runs).toBe(1);
  });

  it('refuses a content-bearing v: 1 request in PLAINTEXT, and still answers the v: 1 probe sealed', async () => {
    const { w, counter } = await start({ refuseClassical: true });
    await withHybridKey(w);
    const a = await rider(w);
    const refused = await sealedCall(w, { ...COUNT, token: a.token, signer: a.device.signingKey });
    expect(refused.status).toBe(403);
    expect(refused.reply).toBeUndefined();
    expect(refused.body).toMatchObject({ error: { code: 'sealed_version_refused' } });
    expect(counter.runs).toBe(0);
    const probe = await sealedCall(w, PROBE);
    expect(probe.reply?.status).toBe(200);
    expect(probe.body).toMatchObject({ hybrid: true });
    const v2 = await sealedCall(w, {
      ...COUNT,
      token: a.token,
      signer: a.device.signingKey,
      instanceKey: await currentHybridKey(w),
    });
    expect(v2.reply?.status).toBe(204);
    expect(counter.runs).toBe(1);
  });
});
