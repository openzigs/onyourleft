// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **The AI pacer, end to end against the REAL instance** (#2712, ADR 0072):
 * a device connected to an instance that offers a local model asks for the
 * status, records its consent naming the instance and the model address,
 * takes the model slot, asks for a decision and lets the slot go — every call
 * sealed, through the one instance module. The model server is a `fetch` the
 * instance is handed, which records what it was sent.
 *
 * And what must give no decision: no consent, a withdrawn one, an answer the
 * device reads as none, no instance, and a website's copy.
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
import type { LoadedFrom } from './instance-pin';
import {
  createInstancePort,
  INSTANCE_SESSION_STORAGE_KEY,
  type InstanceStorage,
} from './instance-port';
import type { InstanceSend } from './instance-transport';
import { createPacerPort, parsePacerReply, parsePacerStatus } from './pacer-port';
import { INSTANCE_ACCOUNT_STORAGE_KEY } from './sign-in';
import { LOADED_FROM_A_WEBSITE, LOADED_LOCALLY } from './testing';

interface IdentityInstance {
  readonly instance: { handler(request: Request): Promise<Response> };
  readonly instanceKeys: { show(): Promise<{ readonly card: string }> };
  readonly tactics: { idle(): Promise<void> };
  close(): Promise<void>;
}

interface ChatRequest {
  readonly body: Readonly<Record<string, unknown>>;
}

interface IdentityTesting {
  readonly TEST_ORIGIN: string;
  startIdentityInstance(options?: {
    bodyLimitBytes?: number;
    tactics?: { local?: () => Promise<unknown>; fetch?: typeof globalThis.fetch };
    /** #3983: the hosted sign-up, which holds an unconfirmed account's writes. */
    usernames?: 'required';
    emailRecovery?: boolean;
    config?: { usernames?: 'required' };
  }): Promise<IdentityInstance>;
}

interface TacticsTesting {
  readonly OFFERED: () => Promise<unknown>;
  readonly PACER_INPUT: Readonly<Record<string, unknown>>;
  readonly PACER_ANSWER: string;
  chatServer(answer: (body: Readonly<Record<string, unknown>>) => string | undefined): {
    readonly fetch: typeof globalThis.fetch;
    readonly requests: ChatRequest[];
  };
  asksForPacer(body: Readonly<Record<string, unknown>>): boolean;
}

const INSTANCE = (path: string): string =>
  new URL(`../../../instance/src/${path}`, import.meta.url).href;
const NOW = unixSeconds(1_790_000_000);

let testing: IdentityTesting;
let tactics: TacticsTesting;
const worlds: IdentityInstance[] = [];
const harnesses: StoreHarness[] = [];

beforeAll(async () => {
  testing = (await import(
    /* @vite-ignore */ INSTANCE('auth/identity-testing.ts')
  )) as IdentityTesting;
  tactics = (await import(
    /* @vite-ignore */ INSTANCE('analysis/tactics-testing.ts')
  )) as TacticsTesting;
});

afterEach(async () => {
  for (const world of worlds.splice(0)) {
    await world.tactics.idle();
    await world.close();
  }
  for (const harness of harnesses.splice(0)) await harness.destroy();
});

async function world(answer: () => string | undefined, hosted = false) {
  const server = tactics.chatServer((body) =>
    tactics.asksForPacer(body) ? answer() : '{"bots":[]}',
  );
  const w = await testing.startIdentityInstance({
    bodyLimitBytes: 1024 * 1024,
    tactics: { local: tactics.OFFERED, fetch: server.fetch },
    // #3983: one setting, read by the identity and by `GET /instance`, as one Config is.
    ...(hosted
      ? { usernames: 'required', emailRecovery: true, config: { usernames: 'required' } }
      : {}),
  });
  worlds.push(w);
  const seen: string[] = [];
  const send: InstanceSend = async (url, init) => {
    seen.push(`${init.method ?? 'GET'} ${new URL(url).pathname}`);
    return w.instance.handler(new Request(url, init));
  };
  return { w, send, seen, server };
}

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

async function device(send: InstanceSend, loadedFrom: LoadedFrom = LOADED_LOCALLY) {
  const harness = createStoreHarness();
  harnesses.push(harness);
  let open: PersistentStore | undefined;
  await harness.write((store) => {
    open = store;
    return ensureLocalAthlete(store, NOW);
  });
  const store = (): PersistentStore => open as PersistentStore;
  const storage = mapStorage();
  const signingKey = () => ensureDeviceSigningKey(store(), LOCAL_ATHLETE, { now: () => NOW });
  const sealing = { storage, loadedFrom, signingKey, send, now: () => NOW * 1000 };
  const instance = createInstancePort({
    ...sealing,
    ensureLocalAthlete: () => ensureLocalAthlete(store(), NOW),
  });
  return { instance, storage, pacers: createPacerPort(sealing) };
}

async function connected(send: InstanceSend, w: IdentityInstance, loadedFrom?: LoadedFrom) {
  const on = await device(send, loadedFrom);
  const card = (await w.instanceKeys.show()).card;
  expect(await on.instance.connect(testing.TEST_ORIGIN, 'Anna', card)).toMatchObject({
    kind: 'connected',
  });
  return on;
}

describe('the AI pacer, from the instance (#2712)', () => {
  it('asks, consents naming the place, takes the slot, decides and lets it go — every call sealed', async () => {
    const { w, send, seen, server } = await world(() => tactics.PACER_ANSWER);
    const { pacers } = await connected(send, w);
    expect(pacers.offered()).toBe(true);

    const before = await pacers.pacerStatus();
    expect(before).toMatchObject({ kind: 'offered', consented: false });
    if (before.kind !== 'offered') throw new Error('not offered');
    expect(before.instance).toBe(testing.TEST_ORIGIN);
    // No consent: refused before a model is called.
    expect(await pacers.decidePacer(tactics.PACER_INPUT as never)).toEqual({ kind: 'refused' });
    expect(server.requests).toEqual([]);

    expect(await pacers.consentToPacer(before)).toMatchObject({ kind: 'offered', consented: true });
    // Read back through a fresh status, as the chooser next reads it.
    expect(await pacers.pacerStatus()).toMatchObject({ consented: true });
    // #2835: the ride menu's warm-up, before the ride: the pacer's own shape, sealed, and no slot.
    expect(await pacers.warmPacer()).toBe(true);
    await w.tactics.idle();
    expect(server.requests).toHaveLength(1);
    expect(tactics.asksForPacer(server.requests[0]!.body)).toBe(true);
    expect((server.requests[0]!.body.options as { num_predict: number }).num_predict).toBe(1);
    server.requests.length = 0;

    expect(await pacers.startPacerRide()).toBe(true);
    await w.tactics.idle();
    // #2835: a line and nothing else. No direction comes back for the device to ride.
    expect(await pacers.decidePacer(tactics.PACER_INPUT as never)).toEqual({
      kind: 'answer',
      say: 'Nice and steady, stay on my wheel.',
    });
    await pacers.endPacerRide();

    // The pacer state reached the model as it was built, less the plan and
    // after the instance's own story line, and nothing else of the rider's.
    const asked = server.requests.find((each) => tactics.asksForPacer(each.body));
    const messages = asked?.body.messages as { content: string }[] | undefined;
    const [story, state] = (messages?.[1]?.content ?? '').split('\n');
    expect(story).toMatch(/^Story so far: /);
    const shown = Object.fromEntries(
      Object.entries(tactics.PACER_INPUT as Record<string, unknown>).filter(
        ([key]) => key !== 'plan',
      ),
    );
    expect(JSON.parse(state ?? 'null')).toEqual(shown);
    // Every call went out sealed: no inner path is on the wire.
    expect(seen.some((each) => each.includes('/v1/analysis/'))).toBe(false);

    expect(await pacers.withdrawPacerConsent()).toMatchObject({ consented: false });
    expect(await pacers.decidePacer(tactics.PACER_INPUT as never)).toEqual({ kind: 'refused' });
    // With no consent the warm-up is refused too, and nothing is sent.
    const sent = server.requests.length;
    expect(await pacers.warmPacer()).toBe(false);
    await w.tactics.idle();
    expect(server.requests).toHaveLength(sent);
  });

  it('reads an answer the device will not show as no line', async () => {
    const answers = [
      JSON.stringify({ say: 'Hold 3000 watts.' }),
      // #2835: an answer that tries to direct the pacer.
      JSON.stringify({ plan: 'even', intent: 'ease', say: 'Stay with me.' }),
      undefined,
    ];
    let next = 0;
    const { w, send } = await world(() => answers[next++]);
    const { pacers } = await connected(send, w);
    const status = await pacers.pacerStatus();
    if (status.kind !== 'offered') throw new Error('not offered');
    await pacers.consentToPacer(status);
    expect(await pacers.decidePacer(tactics.PACER_INPUT as never)).toEqual({ kind: 'invalid' });
    expect(await pacers.decidePacer(tactics.PACER_INPUT as never)).toEqual({ kind: 'invalid' });
    expect(await pacers.decidePacer(tactics.PACER_INPUT as never)).toEqual({ kind: 'failed' });
  });

  it('offers nothing and sends nothing with no instance, or from a website’s copy', async () => {
    const { w, send, seen } = await world(() => tactics.PACER_ANSWER);
    const alone = await device(send);
    expect(alone.pacers.offered()).toBe(false);
    expect(await alone.pacers.decidePacer(tactics.PACER_INPUT as never)).toEqual({
      kind: 'failed',
    });
    expect(await alone.pacers.warmPacer()).toBe(false);
    expect(seen).toEqual([]);
    const anna = await connected(send, w);
    expect(anna.pacers.offered()).toBe(true);
    const website = await device(send, LOADED_FROM_A_WEBSITE);
    for (const key of [INSTANCE_ACCOUNT_STORAGE_KEY, INSTANCE_SESSION_STORAGE_KEY]) {
      const value = anna.storage.getItem(key);
      if (value !== null) website.storage.setItem(key, value);
    }
    seen.length = 0;
    expect(website.pacers.offered()).toBe(false);
    expect(await website.pacers.decidePacer(tactics.PACER_INPUT as never)).toEqual({
      kind: 'failed',
    });
    expect(seen).toEqual([]);
  });
});

describe('an account the hosted sign-up still holds (#3983)', () => {
  it('reads the held consent as `unconfirmed`, and no consent is recorded', async () => {
    const { w, send, server } = await world(() => tactics.PACER_ANSWER, true);
    const on = await device(send);
    const card = (await w.instanceKeys.show()).card;
    expect(
      await on.instance.connect(testing.TEST_ORIGIN, 'Anna', card, {
        username: 'anna_r',
        recoveryEmail: 'anna@example.org',
        confirmsAdult: true,
        consentsToHealthData: true,
      }),
    ).toMatchObject({ kind: 'connected' });
    // Reading the status is not held: it keeps nothing and spends nothing.
    const before = await on.pacers.pacerStatus();
    expect(before).toMatchObject({ kind: 'offered', consented: false });
    if (before.kind !== 'offered') throw new Error('not offered');
    expect(await on.pacers.consentToPacer(before)).toEqual({ kind: 'unconfirmed' });
    // Read back through a fresh status, as the chooser next reads it.
    expect(await on.pacers.pacerStatus()).toMatchObject({ consented: false });
    expect(server.requests).toEqual([]);
  });

  it('reads a held decision as `refused`, so the pacer stops asking for the ride (#4020)', async () => {
    const { w, send, server } = await world(() => tactics.PACER_ANSWER, true);
    const on = await device(send);
    const card = (await w.instanceKeys.show()).card;
    expect(
      await on.instance.connect(testing.TEST_ORIGIN, 'Anna', card, {
        username: 'anna_r',
        recoveryEmail: 'anna@example.org',
        confirmsAdult: true,
        consentsToHealthData: true,
      }),
    ).toMatchObject({ kind: 'connected' });
    expect(await on.pacers.decidePacer(tactics.PACER_INPUT as never)).toEqual({ kind: 'refused' });
    expect(server.requests).toEqual([]);
  });
});

describe('what this device reads back from the instance (#2712)', () => {
  it('reads an answer again, whatever the instance checked', () => {
    expect(parsePacerReply(200, { say: 'Stay with me.' })).toEqual({
      kind: 'answer',
      say: 'Stay with me.',
    });
    for (const body of [
      { say: '', watts: 900 },
      { say: 'Your TSS is fine.' },
      // #2835: an instance from before it, or one that answers a direction: no line, and nothing ridden.
      { plan: 'even', intent: 'hold', say: 'Stay with me.' },
      { say: 'Stay with me.', intent: 'lift' },
      null,
    ]) {
      expect(parsePacerReply(200, body), JSON.stringify(body)).toEqual({ kind: 'invalid' });
    }
  });

  it('reads a refusal before a model, a model miss and anything else apart', () => {
    const coded = (code: string) => ({ error: { code } });
    for (const code of ['tactics_consent_required', 'local_unavailable', 'tactics_busy']) {
      expect(parsePacerReply(409, coded(code))).toEqual({ kind: 'refused' });
    }
    // #4004: the project's key, refused for the rest of the ride, and why, so the rider is told.
    expect(parsePacerReply(409, coded('hosted_quota_used'))).toEqual({
      kind: 'refused',
      hosted: 'minutes-used',
    });
    for (const code of ['hosted_ceiling_reached', 'hosted_unavailable']) {
      expect(parsePacerReply(409, coded(code))).toEqual({ kind: 'refused', hosted: 'unavailable' });
    }
    expect(parsePacerReply(502, coded('tactics_invalid'))).toEqual({ kind: 'invalid' });
    expect(parsePacerReply(502, coded('tactics_failed'))).toEqual({ kind: 'failed' });
    expect(parsePacerReply(429, coded('rate_limited'))).toEqual({ kind: 'failed' });
    expect(parsePacerReply(500, 'oops')).toEqual({ kind: 'failed' });
    // #4020: the hosted sign-up's hold is a stop — that code on a 403, and on no other status.
    expect(parsePacerReply(403, coded('account_unconfirmed'))).toEqual({ kind: 'refused' });
    expect(parsePacerReply(500, coded('account_unconfirmed'))).toEqual({ kind: 'failed' });
  });

  it('reads a status, and nothing that is not one', () => {
    expect(
      parsePacerStatus({
        offered: true,
        instance: 'https://ride.example',
        modelAddress: 'http://127.0.0.1:11434/v1',
        consent: null,
        consented: false,
      }),
    ).toEqual({
      kind: 'offered',
      instance: 'https://ride.example',
      modelAddress: 'http://127.0.0.1:11434/v1',
      consented: false,
    });
    // #4004: the project's hosted instance says its model is an AI service on its own key.
    expect(
      parsePacerStatus({
        offered: true,
        instance: 'https://ride.example',
        modelAddress: 'https://models.example',
        consent: null,
        consented: true,
        hosted: true,
      }),
    ).toEqual({
      kind: 'offered',
      instance: 'https://ride.example',
      modelAddress: 'https://models.example',
      consented: true,
      hosted: true,
    });
    expect(parsePacerStatus({ offered: false, consented: false })).toEqual({ kind: 'not-offered' });
    expect(parsePacerStatus({ offered: true, consented: false })).toEqual({ kind: 'unavailable' });
    expect(parsePacerStatus('yes')).toEqual({ kind: 'unavailable' });
  });
});
