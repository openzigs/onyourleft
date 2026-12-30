// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * The client half of a sealed call (#1191, ADR 0047 D-8, D-9), against an
 * instance played here by `@onyourleft/domain`'s own opening half over real
 * WebCrypto — the client cannot import `apps/instance`, and the instance's own
 * order of checks is `apps/instance/src/sealed/sealed.test.ts`'s. What is held
 * here: the clock offset (re-signed once, kept, never taken from plaintext,
 * and the two notices), streams finished or cut, the pasted key's padding, and
 * that no ephemeral secret is written anywhere.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  decodeFrame,
  openSealedRequest,
  parseSealedEnvelope,
  sealedReplyWriter,
  sessionTokenSha256,
  SEALED_END_KIND,
  unpad,
  utf8Encode,
  type SealedInstanceKey,
  type SigningKey,
} from '@onyourleft/domain';
import { webCryptoHpkePrimitives, webCryptoSha256, webXWingEncapsulator } from '@onyourleft/store';

import { HYBRID_STATE_STORAGE_KEY, ProbeBackoff, readHybridState } from './hybrid-sealing';
import {
  clockOffsetNotice,
  createInstanceClock,
  INSTANCE_CLOCK_WRONG_NOTICE,
  INSTANCE_TIMEOUT_MILLISECONDS,
  InstanceUnreachableError,
  MAXIMUM_SEALED_CALL_MILLISECONDS,
  SEALED_CALL_CACHE,
  sealedInstance,
  type HybridSealing,
  type InstanceSend,
} from './instance-transport';

const ORIGIN = 'https://ride.example';
const KEY_ID = '0123456789abcdef';
const T0_SECONDS = 1_790_000_000;
/** The classical serial the played instance's key carries. */
const CLASSICAL_SERIAL = 4;

/**
 * ADR 0109 D-5's half of a call, which every call takes since #3935: a device
 * holding a negative probe answer for {@link CLASSICAL_SERIAL}, so it seals
 * `v: 1` with no probe first — what every test outside the hybrid block is about.
 */
function negativeAnswer(): HybridSealing {
  const map = new Map([
    [HYBRID_STATE_STORAGE_KEY, JSON.stringify({ [ORIGIN]: { n: CLASSICAL_SERIAL } })],
  ]);
  return {
    xwing: webXWingEncapsulator,
    storage: {
      getItem: (key) => map.get(key) ?? null,
      setItem: (key, value) => void map.set(key, value),
    },
    refresh: () => Promise.resolve({}),
    backoff: new ProbeBackoff(),
  };
}

/** A device key that signs with WebCrypto and is never exported. */
async function deviceKey(): Promise<SigningKey> {
  const pair = await crypto.subtle.generateKey({ name: 'Ed25519' }, false, ['sign', 'verify']);
  const publicKey = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  return {
    algorithm: 'Ed25519',
    publicKey,
    sign: async (message) =>
      new Uint8Array(await crypto.subtle.sign('Ed25519', pair.privateKey, new Uint8Array(message))),
  };
}

interface Played {
  readonly send: InstanceSend & ReturnType<typeof vi.fn>;
  /** The instance's clock, Unix seconds. */
  clock: number;
  /** What each request's inner header said. */
  readonly seen: { method: string; path: string; issuedAt: number; lastEventId?: string }[];
  readonly instanceKey: { keyId: string; publicKey: Uint8Array; serial: number };
}

/**
 * An instance played by the domain's opening half: it opens, refuses a stale
 * `issuedAt` sealed with its time, and otherwise answers `{ path }` — or, for
 * `/v1/stream`, a stream shaped by `streamFrames`.
 */
async function playInstance(
  options: {
    advancePerRequest?: number;
    plaintextStale?: boolean;
    streamFrames?: (events: readonly string[]) => readonly string[];
    /** #1102: the stream's body sends its frames and then stays open, sending nothing. */
    openEnded?: boolean;
    /** #2776: every whole call is answered with this body, SEALED, status 400. */
    sealedRefusal?: unknown;
    /** #3913: the instance holds a hybrid key, so every reply it seals carries the mark. */
    marked?: boolean;
  } = {},
): Promise<Played> {
  const pair = await webCryptoHpkePrimitives.generateX25519KeyPair();
  const played: Played = {
    clock: T0_SECONDS,
    seen: [],
    instanceKey: { keyId: KEY_ID, publicKey: pair.publicKey, serial: CLASSICAL_SERIAL },
    send: vi.fn(async (_url: string, init: RequestInit) => {
      const envelope = parseSealedEnvelope(
        JSON.parse(init.body as string) as Record<string, unknown>,
      );
      if (envelope === undefined) throw new Error('not an envelope');
      const authorization = new Headers(init.headers).get('authorization');
      const token = authorization?.replace(/^Bearer /, '') ?? null;
      const binding = {
        instanceOrigin: ORIGIN,
        keyId: KEY_ID,
        tokenSha256: token === null ? null : await sessionTokenSha256(webCryptoSha256, token),
      };
      const opened = await openSealedRequest(webCryptoHpkePrimitives, pair, envelope, binding);
      const { header } = decodeFrame(unpad(opened.padded));
      played.seen.push(header as Played['seen'][number]);
      const now = played.clock;
      played.clock += options.advancePerRequest ?? 0;
      const writer = await sealedReplyWriter(webCryptoHpkePrimitives, opened.context, binding, {
        hybridRequired: options.marked === true,
      });
      const reply = async (status: number, body: unknown) =>
        new Response(
          JSON.stringify(
            await writer.reply(status, 'application/json', utf8Encode(JSON.stringify(body))),
          ),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      if (Math.abs(now - (header.issuedAt as number)) > 120) {
        const stale = { error: { code: 'stale_request', message: '' }, instanceTime: now };
        if (options.plaintextStale === true) {
          return new Response(JSON.stringify(stale), { status: 401 });
        }
        return reply(401, stale);
      }
      if (header.path === '/v1/stream') {
        const after = Number(header.lastEventId ?? '0');
        const events: string[] = [];
        for (let id = after + 1; id <= 3; id += 1) {
          events.push(await writer.event(String(id), 'section', utf8Encode(`part ${String(id)}`)));
        }
        events.push(await writer.event(String(3), SEALED_END_KIND, new Uint8Array(0)));
        const shaped = options.streamFrames?.(events) ?? events;
        const text = shaped.map((data) => `data: ${data}\n\n`).join('');
        if (options.openEnded === true) {
          const body = new ReadableStream<Uint8Array>({
            start: (controller) => {
              controller.enqueue(utf8Encode(text));
            },
          });
          return new Response(body, {
            status: 200,
            headers: { 'content-type': 'text/event-stream' },
          });
        }
        return new Response(text, {
          status: 200,
          headers: { 'content-type': 'text/event-stream' },
        });
      }
      if (options.sealedRefusal !== undefined) return reply(400, options.sealedRefusal);
      return reply(200, { path: header.path });
    }) as InstanceSend & ReturnType<typeof vi.fn>,
  };
  return played;
}

async function client(played: Played, deviceSecondsBehind = 0, send?: 'platform') {
  const clock = createInstanceClock();
  const signingKey = await deviceKey();
  const http = sealedInstance(
    ORIGIN,
    {
      instanceKey: played.instanceKey,
      signingKey,
      primitives: webCryptoHpkePrimitives,
      sha256: webCryptoSha256,
      clock,
      now: () => (T0_SECONDS - deviceSecondsBehind) * 1000,
      hybrid: negativeAnswer(),
    },
    // `'platform'`: no sender handed in, so the platform's own is used.
    send === 'platform' ? undefined : played.send,
  );
  return { http, clock };
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('the copy that opens in a browser — #5059', () => {
  it.each([
    ['web', 0],
    ['', 2],
  ])('in a “%s” build, %i sealed requests leave of a call and a stream', async (channel, sent) => {
    vi.stubEnv('VITE_OYL_RELEASE_CHANNEL', channel);
    const played = await playInstance();
    vi.stubGlobal('fetch', played.send);
    const { http } = await client(played, 0, 'platform');
    const answers = await Promise.allSettled([
      http.call('POST', '/v1/sync', { token: 'tok', body: {} }),
      http.stream('/v1/stream', { token: 'tok', onEvent: () => undefined }),
    ]);
    expect(played.send).toHaveBeenCalledTimes(sent);
    expect(answers.map((answer) => answer.status)).toEqual(
      sent === 0 ? ['rejected', 'rejected'] : ['fulfilled', 'fulfilled'],
    );
  });
});

describe('a sealed call — #1191', () => {
  it('seals, sends through the one transport, and opens the answer', async () => {
    const played = await playInstance();
    const { http } = await client(played);
    const answer = await http.call('POST', '/v1/auth/session', { token: 'tok', body: { a: 1 } });
    // #4473: and says it came sealed from the instance.
    expect(answer).toEqual({ status: 200, body: { path: '/v1/auth/session' }, sealed: true });
    const [url, init] = played.send.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${ORIGIN}/v1/sealed`);
    expect(init.method).toBe('POST');
    expect(init.redirect).toBe('error');
    expect(init.body as string).not.toContain('auth/session');
  });

  it('lets the browser keep the instance’s preflight answer, and nothing ambient rides along (#2796)', async () => {
    // `no-store` (or `no-cache`) makes Chromium ask a CORS preflight before
    // every sealed call: one more round trip through the tunnel per AI
    // decision. A plaintext call keeps `no-store` (instance-transport.test.ts).
    const played = await playInstance();
    const { http } = await client(played);
    await http.call('POST', '/v1/analysis/pacer/decide', { token: 't', body: { a: 1 } });
    await http.stream('/v1/stream', { token: 't', onEvent: () => undefined });
    expect(SEALED_CALL_CACHE).toBe('default');
    const inits = played.send.mock.calls.map(([, init]) => init as RequestInit);
    expect(inits).toHaveLength(2);
    for (const init of inits) {
      expect(init).toMatchObject({
        method: 'POST',
        cache: 'default',
        redirect: 'error',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
      });
    }
  });

  it('refuses a path it would not send in plaintext, having sent nothing', async () => {
    const played = await playInstance();
    const { http } = await client(played);
    await expect(http.call('GET', '/v1/../auth')).rejects.toThrow(InstanceUnreachableError);
    expect(played.send).not.toHaveBeenCalled();
  });

  it('gives one call the time it asked for, never more than a minute, and fifteen seconds otherwise (#1106)', async () => {
    const timeouts = vi.spyOn(AbortSignal, 'timeout');
    const played = await playInstance();
    const { http } = await client(played);
    await http.call('POST', '/v1/x', { token: 't' });
    await http.call('POST', '/v1/x', { token: 't', timeoutMilliseconds: 30_000 });
    await http.call('POST', '/v1/x', { token: 't', timeoutMilliseconds: 600_000 });
    expect(timeouts.mock.calls.map(([milliseconds]) => milliseconds)).toEqual([
      INSTANCE_TIMEOUT_MILLISECONDS,
      30_000,
      MAXIMUM_SEALED_CALL_MILLISECONDS,
    ]);
    expect(INSTANCE_TIMEOUT_MILLISECONDS).toBe(15_000);
    expect(MAXIMUM_SEALED_CALL_MILLISECONDS).toBe(60_000);
  });

  it('pads a pasted key’s request to at least 1 KiB', async () => {
    const played = await playInstance();
    const { http } = await client(played);
    await http.call('POST', '/v1/x', { token: 't', body: { k: 'sk-1' } });
    await http.call('POST', '/v1/x', { token: 't', body: { k: 'sk-1' }, pastedKey: true });
    const lengths = played.send.mock.calls.map(
      ([, init]) => (JSON.parse((init as RequestInit).body as string) as { ct: string }).ct.length,
    );
    expect(lengths[0]).toBe(Math.ceil(((512 + 16) * 4) / 3));
    expect(lengths[1]).toBe(Math.ceil(((1024 + 16) * 4) / 3));
  });
});

describe('the clock offset (D-9)', () => {
  it('re-signs once with the instance’s time, keeps the offset, and pays no second round trip after', async () => {
    const played = await playInstance();
    const { http, clock } = await client(played, 600);
    const first = await http.call('GET', '/v1/x', { token: 't' });
    expect(first.status).toBe(200);
    expect(played.send).toHaveBeenCalledTimes(2);
    expect(played.seen[1]?.issuedAt).toBe(T0_SECONDS);
    expect(clock.offsetSeconds(ORIGIN)).toBe(600);
    expect(first.notice).toEqual({
      kind: 'clock-offset',
      minutes: 10,
      text: clockOffsetNotice(10),
    });
    const second = await http.call('GET', '/v1/y', { token: 't' });
    expect(second.status).toBe(200);
    expect(second.notice).toBeUndefined();
    expect(played.send).toHaveBeenCalledTimes(3);
  });

  it('keeps an offset under five minutes without telling the rider', async () => {
    const played = await playInstance();
    const { http, clock } = await client(played, 180);
    const answer = await http.call('GET', '/v1/x', { token: 't' });
    expect(answer.status).toBe(200);
    expect(answer.notice).toBeUndefined();
    expect(clock.offsetSeconds(ORIGIN)).toBe(180);
  });

  it('says the instance’s clock looks wrong on a second `stale_request`', async () => {
    const played = await playInstance({ advancePerRequest: 1_000 });
    const { http } = await client(played, 600);
    const answer = await http.call('GET', '/v1/x', { token: 't' });
    expect(played.send).toHaveBeenCalledTimes(2);
    expect(answer.notice).toEqual({
      kind: 'instance-clock-wrong',
      text: INSTANCE_CLOCK_WRONG_NOTICE,
    });
  });

  it('never takes the offset from a plaintext answer, which the edge could write', async () => {
    const played = await playInstance({ plaintextStale: true });
    const { http, clock } = await client(played, 600);
    const answer = await http.call('GET', '/v1/x', { token: 't' });
    expect(answer.status).toBe(401);
    expect(played.send).toHaveBeenCalledTimes(1);
    expect(clock.offsetSeconds(ORIGIN)).toBe(0);
    expect(answer.notice).toBeUndefined();
  });
});

describe('a plaintext 200 is never an answer (#1205 review)', () => {
  async function forging(response: () => Response) {
    const played = await playInstance();
    const forged = {
      ...played,
      send: vi.fn(() => Promise.resolve(response())) as unknown as Played['send'],
    };
    return client(forged);
  }

  it('fails a call whose 200 is not a sealed reply', async () => {
    const { http } = await forging(
      () => new Response(JSON.stringify({ forged: true }), { status: 200 }),
    );
    await expect(http.call('POST', '/v1/sync/records', { token: 't' })).rejects.toBeInstanceOf(
      InstanceUnreachableError,
    );
  });

  it('fails a stream whose 200 is a plaintext body', async () => {
    const { http } = await forging(
      () =>
        new Response(JSON.stringify({ forged: true }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
    );
    await expect(
      http.stream('/v1/stream', { token: 't', onEvent: () => undefined }),
    ).rejects.toBeInstanceOf(InstanceUnreachableError);
  });

  it('fails, as unreachable, a sealed-looking reply that does not open', async () => {
    const played = await playInstance();
    const real = played.send;
    const tampered = {
      ...played,
      send: vi.fn(async (url: string, init: RequestInit) => {
        const response = await real(url, init);
        const reply = JSON.parse(await response.text()) as Record<string, string>;
        const ct = String(reply.ct);
        reply.ct = `${ct[0] === 'A' ? 'B' : 'A'}${ct.slice(1)}`;
        return new Response(JSON.stringify(reply), { status: 200 });
      }) as unknown as Played['send'],
    };
    const { http } = await client(tampered);
    await expect(http.call('GET', '/v1/x', { token: 't' })).rejects.toBeInstanceOf(
      InstanceUnreachableError,
    );
  });

  it('still returns a plaintext non-200 refusal as it is', async () => {
    const { http } = await forging(
      () => new Response(JSON.stringify({ error: { code: 'x' } }), { status: 429 }),
    );
    expect((await http.call('GET', '/v1/x', { token: 't' })).status).toBe(429);
  });
});

describe('a sealed stream (D-9)', () => {
  it('is finished only on its sealed `end` event', async () => {
    const played = await playInstance();
    const { http } = await client(played);
    const events: string[] = [];
    const result = await http.stream('/v1/stream', {
      token: 't',
      onEvent: (event) => events.push(`${event.id}:${event.kind}:${event.data}`),
    });
    expect(result).toEqual({ outcome: 'finished', lastEventId: '3' });
    expect(events).toEqual(['1:section:part 1', '2:section:part 2', '3:section:part 3']);
  });

  it('is cut when the `end` event never comes, and names the last event opened', async () => {
    const played = await playInstance({ streamFrames: (events) => events.slice(0, 2) });
    const { http } = await client(played);
    const result = await http.stream('/v1/stream', { token: 't', onEvent: () => undefined });
    expect(result).toEqual({ outcome: 'cut', lastEventId: '2' });
  });

  it('is cut at a dropped, duplicated or reordered event', async () => {
    for (const shape of [
      (events: readonly string[]) => [events[0]!, events[2]!, events[3]!],
      (events: readonly string[]) => [events[0]!, events[0]!, ...events.slice(1)],
      (events: readonly string[]) => [events[1]!, events[0]!, ...events.slice(2)],
    ]) {
      const played = await playInstance({ streamFrames: shape });
      const { http } = await client(played);
      const result = await http.stream('/v1/stream', { token: 't', onEvent: () => undefined });
      expect(result.outcome).toBe('cut');
    }
  });

  it('resumes with a new sealed request naming the last event id', async () => {
    const played = await playInstance();
    const { http } = await client(played);
    const ids: string[] = [];
    const result = await http.stream('/v1/stream', {
      token: 't',
      lastEventId: '2',
      onEvent: (event) => ids.push(event.id),
    });
    expect(played.seen[0]?.lastEventId).toBe('2');
    expect(ids).toEqual(['3']);
    expect(result.outcome).toBe('finished');
  });
});

describe('a sealed stream the reader lets go of, or that falls silent (#1102)', () => {
  it('ends cut when its signal aborts, naming the last event opened', async () => {
    const played = await playInstance({
      openEnded: true,
      streamFrames: (events) => events.slice(0, 2),
    });
    const { http } = await client(played);
    const stop = new AbortController();
    const ids: string[] = [];
    const result = await http.stream('/v1/stream', {
      token: 't',
      signal: stop.signal,
      onEvent: (event) => {
        ids.push(event.id);
        if (event.id === '2') stop.abort();
      },
    });
    expect(ids).toEqual(['1', '2']);
    expect(result).toEqual({ outcome: 'cut', lastEventId: '2' });
  });

  it('ends cut when nothing, not even a heartbeat, comes within its idle bound', async () => {
    const played = await playInstance({
      openEnded: true,
      streamFrames: (events) => events.slice(0, 1),
    });
    const { http } = await client(played);
    const result = await http.stream('/v1/stream', {
      token: 't',
      idleMilliseconds: 20,
      onEvent: () => undefined,
    });
    expect(result).toEqual({ outcome: 'cut', lastEventId: '1' });
    // A 20 ms bound: a test that outlives 3 s means the idle cut is gone, and
    // the timeout makes that a red test instead of a hung suite.
  }, 3_000);

  it('keeps reading a stream whose heartbeats come within the bound', async () => {
    const played = await playInstance();
    const { http } = await client(played);
    const result = await http.stream('/v1/stream', {
      token: 't',
      idleMilliseconds: 5_000,
      onEvent: () => undefined,
    });
    expect(result).toEqual({ outcome: 'finished', lastEventId: '3' });
  });

  it('hands the request itself a signal the reader’s abort aborts, so fetch stops too', async () => {
    const played = await playInstance();
    const { http } = await client(played);
    const stop = new AbortController();
    await http.stream('/v1/stream', { token: 't', signal: stop.signal, onEvent: () => undefined });
    const signal = (played.send.mock.calls[0]?.[1] as RequestInit | undefined)?.signal;
    expect(signal?.aborted).toBe(false);
    stop.abort();
    expect(signal?.aborted).toBe(true);
  });
});

describe('no device secret is kept (D-2)', () => {
  it('writes nothing to IndexedDB or localStorage, logs nothing, and exports no private key', async () => {
    const databases = async () => (await indexedDB.databases()).map((each) => each.name).sort();
    const before = { databases: await databases(), stored: localStorage.length };
    const logs = (['log', 'info', 'warn', 'error', 'debug'] as const).map((method) =>
      vi.spyOn(console, method).mockImplementation(() => undefined),
    );
    const exported = vi.spyOn(crypto.subtle, 'exportKey');
    const played = await playInstance();
    const { http } = await client(played, 600);
    exported.mockClear();
    await http.call('POST', '/v1/x', { token: 't', body: { key: 'sk-pasted' }, pastedKey: true });
    await http.stream('/v1/stream', { token: 't', onEvent: () => undefined });
    expect(await databases()).toEqual(before.databases);
    expect(localStorage.length).toBe(before.stored);
    for (const spy of logs) expect(spy).not.toHaveBeenCalled();
    for (const [, key] of exported.mock.calls) expect(key.type).toBe('public');
    // The ephemeral keys the client generated are not extractable at all.
    const generated = await webCryptoHpkePrimitives.generateX25519KeyPair();
    expect(generated.privateKey.extractable).toBe(false);
  });
});

describe('a key the instance no longer holds (#2776)', () => {
  const KEY_UNKNOWN = { error: { code: 'instance_key_unknown', message: '' } };

  /**
   * A client that seals to a RETIRED key first: the edge in front of `played`
   * answers a request sealed to any key but the instance's a plaintext
   * `instance_key_unknown`, as the instance does past a key's overlap.
   */
  async function rekeying(
    played: Played,
    refresh: (retired: SealedInstanceKey) => Promise<SealedInstanceKey | undefined>,
  ) {
    const retired = {
      keyId: 'fedcba9876543210',
      publicKey: (await webCryptoHpkePrimitives.generateX25519KeyPair()).publicKey,
      // The serial the device holds a negative probe answer for: a key at it is sealed to at once.
      serial: CLASSICAL_SERIAL,
    };
    const sealedTo: string[] = [];
    const refreshed: string[] = [];
    const send: InstanceSend = async (url, init) => {
      const keyId = (JSON.parse(init.body as string) as { keyId: string }).keyId;
      sealedTo.push(keyId);
      if (keyId !== KEY_ID) return new Response(JSON.stringify(KEY_UNKNOWN), { status: 400 });
      return played.send(url, init);
    };
    const http = sealedInstance(
      ORIGIN,
      {
        instanceKey: retired,
        signingKey: await deviceKey(),
        primitives: webCryptoHpkePrimitives,
        sha256: webCryptoSha256,
        clock: createInstanceClock(),
        now: () => T0_SECONDS * 1000,
        refreshKey: async (used) => {
          refreshed.push(used.keyId);
          return refresh(retired);
        },
        hybrid: negativeAnswer(),
      },
      send,
    );
    return { http, sealedTo, refreshed, retired };
  }

  it('seals the call again ONCE to the key handed back, and every later call to it', async () => {
    const played = await playInstance();
    const { http, sealedTo, refreshed, retired } = await rekeying(played, async () =>
      Promise.resolve(played.instanceKey),
    );
    expect(await http.call('GET', '/v1/auth/session', { token: 't' })).toEqual({
      status: 200,
      body: { path: '/v1/auth/session' },
      sealed: true,
    });
    expect(refreshed).toEqual([retired.keyId]);
    // The plaintext refusal was no readable sealed reply, so the device is in
    // "probes only" (ADR 0109 D-5 limit 2): the new key is probed, then the
    // call goes once (#3935: every call takes the hybrid half).
    expect(sealedTo).toEqual([retired.keyId, KEY_ID, KEY_ID]);
    expect(played.seen.map((each) => each.path)).toEqual(['/v1/sealed/probe', '/v1/auth/session']);
    sealedTo.length = 0;
    expect((await http.call('GET', '/v1/auth/session', { token: 't' })).status).toBe(200);
    expect(sealedTo).toEqual([KEY_ID]);
    expect(refreshed).toHaveLength(1);
  });

  it('sends nothing again when the same key, or none, comes back: a forged refusal earns no second copy', async () => {
    const played = await playInstance();
    for (const back of ['same', 'none'] as const) {
      const { http, sealedTo, refreshed, retired } = await rekeying(played, async (retiredKey) =>
        Promise.resolve(back === 'same' ? retiredKey : undefined),
      );
      // #4473: a plaintext refusal says it did not come sealed.
      expect(await http.call('POST', '/v1/x', { token: 't', body: {} }), back).toEqual({
        status: 400,
        body: KEY_UNKNOWN,
        sealed: false,
      });
      expect(sealedTo, back).toEqual([retired.keyId]);
      expect(refreshed, back).toEqual([retired.keyId]);
    }
  });

  it('seals a call or a stream again at most once, even when the new key is refused too', async () => {
    const played = await playInstance();
    const other = {
      keyId: '0000000000000001',
      publicKey: (await webCryptoHpkePrimitives.generateX25519KeyPair()).publicKey,
    };
    const { http, sealedTo, retired } = await rekeying(played, async () => Promise.resolve(other));
    // The new key is probed first ("probes only" after a plaintext refusal),
    // and refused too: no answer, so the call itself is never sent again.
    await expect(http.call('GET', '/v1/x', { token: 't' })).rejects.toMatchObject({
      why: 'waiting-for-instance',
    });
    expect(sealedTo).toEqual([retired.keyId, other.keyId]);
    const streamed = await rekeying(played, async () => Promise.resolve(other));
    await expect(
      streamed.http.stream('/v1/stream', { token: 't', onEvent: () => undefined }),
    ).rejects.toMatchObject({ why: 'waiting-for-instance' });
    expect(streamed.sealedTo).toEqual([streamed.retired.keyId, other.keyId]);
    expect(played.seen).toEqual([]);
  });

  it('never acts on a SEALED `instance_key_unknown`: only a plaintext one is that refusal', async () => {
    const played = await playInstance({ sealedRefusal: KEY_UNKNOWN });
    const refreshKey = vi.fn(async () => Promise.resolve(played.instanceKey));
    const http = sealedInstance(
      ORIGIN,
      {
        instanceKey: played.instanceKey,
        signingKey: await deviceKey(),
        primitives: webCryptoHpkePrimitives,
        sha256: webCryptoSha256,
        clock: createInstanceClock(),
        now: () => T0_SECONDS * 1000,
        refreshKey,
        hybrid: negativeAnswer(),
      },
      played.send,
    );
    expect((await http.call('GET', '/v1/x', { token: 't' })).status).toBe(400);
    expect(refreshKey).not.toHaveBeenCalled();
    expect(played.send).toHaveBeenCalledTimes(1);
  });

  it('seals a stream again once to the key handed back, and it finishes', async () => {
    const played = await playInstance();
    const { http, sealedTo, retired } = await rekeying(played, async () =>
      Promise.resolve(played.instanceKey),
    );
    const events: string[] = [];
    const result = await http.stream('/v1/stream', {
      token: 't',
      onEvent: (event) => events.push(event.id),
    });
    expect(result).toEqual({ outcome: 'finished', lastEventId: '3' });
    expect(events).toEqual(['1', '2', '3']);
    // Probed first, as a call is ("probes only" after the plaintext refusal).
    expect(sealedTo).toEqual([retired.keyId, KEY_ID, KEY_ID]);
    expect(played.seen.map((each) => each.path)).toEqual(['/v1/sealed/probe', '/v1/stream']);
  });

  it('ends a stream cut with the refusal when no other key comes back', async () => {
    const played = await playInstance();
    const { http, sealedTo, retired } = await rekeying(played, async (retiredKey) =>
      Promise.resolve(retiredKey),
    );
    const result = await http.stream('/v1/stream', { token: 't', onEvent: () => undefined });
    expect(result).toEqual({ outcome: 'cut', refused: { status: 400, body: KEY_UNKNOWN } });
    expect(sealedTo).toEqual([retired.keyId]);
  });
});

describe('a stream and the hybrid state — #3913, ADR 0109 D-5', () => {
  const SERIAL = 5;
  const HYBRID_ORIGIN_STATE = () => {
    const map = new Map<string, string>();
    return {
      map,
      getItem: (key: string) => map.get(key) ?? null,
      setItem: (key: string, value: string) => void map.set(key, value),
    };
  };
  /** A device holding a negative probe answer for SERIAL: it seals `v: 1` with no probe. */
  async function hybridClient(played: Played) {
    const storage = HYBRID_ORIGIN_STATE();
    storage.setItem(HYBRID_STATE_STORAGE_KEY, JSON.stringify({ [ORIGIN]: { n: SERIAL } }));
    const http = sealedInstance(
      ORIGIN,
      {
        instanceKey: { ...played.instanceKey, serial: SERIAL },
        signingKey: await deviceKey(),
        primitives: webCryptoHpkePrimitives,
        sha256: webCryptoSha256,
        clock: createInstanceClock(),
        now: () => T0_SECONDS * 1000,
        hybrid: {
          xwing: webXWingEncapsulator,
          storage,
          refresh: () => Promise.resolve({}),
          backoff: new ProbeBackoff(),
        },
      },
      played.send,
    );
    return { http, state: () => readHybridState(storage, ORIGIN) };
  }

  it('takes the mark from a sealed event’s header', async () => {
    const played = await playInstance({ marked: true });
    const { http, state } = await hybridClient(played);
    expect(state().hybridRequired).toBe(false);
    const result = await http.stream('/v1/stream', { token: 't', onEvent: () => undefined });
    expect(result.outcome).toBe('finished');
    expect(state().hybridRequired).toBe(true);
  });

  it('a 200 event stream whose first event never opens is no readable reply: probes only', async () => {
    const played = await playInstance({ streamFrames: () => ['not an event'] });
    const { http, state } = await hybridClient(played);
    const result = await http.stream('/v1/stream', { token: 't', onEvent: () => undefined });
    expect(result.outcome).toBe('cut');
    expect(state().probesOnly).toBe(true);
  });

  it('a stream that opened events does not set probes only', async () => {
    const played = await playInstance();
    const { http, state } = await hybridClient(played);
    await http.stream('/v1/stream', { token: 't', onEvent: () => undefined });
    expect(state().probesOnly).toBe(false);
  });
});
