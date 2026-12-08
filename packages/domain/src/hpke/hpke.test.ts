// SPDX-License-Identifier: Apache-2.0

/**
 * HPKE's plumbing, over a stand-in port (#1188).
 *
 * ⚠️ The stand-in below is **not cryptography**, for `identity/testing.ts`'s
 * reason: this package cannot name `crypto`. What it can show is what the
 * module does with what a port hands it — above all that an all-zero
 * Diffie–Hellman output is refused **by the module**, whatever the port did,
 * which no real WebCrypto lets a test reach. RFC 9180's vectors run through
 * the real ports in `packages/store` and `apps/instance`.
 */

import { describe, expect, it } from 'vitest';

import { HpkeError, XWingUnavailableError } from './errors';
import {
  HPKE_RESPONSE_LABEL,
  HPKE_RESPONSE_NONCE_BYTES,
  HPKE_SUITES,
  replyKeys,
  isWellFormedXWingPublicKey,
  openReply,
  sealReply,
  setupBaseRecipient,
  setupBaseSender,
  setupXWingRecipient,
  setupXWingSender,
  XWING_ENC_BYTES,
} from './hpke';
import { assertMessageLimitRaises, malformedXWingPublicKey } from './hpke-testing';
import { XWING_DRAFT_VECTORS } from './hpke-xwing-vectors-testing';
import { fromHex, toHex } from '../identity/hex';
import type { HpkePrimitives, XWingEncapsulator } from './primitives';

/** A deterministic, non-cryptographic byte mixer: every input byte matters. */
function mix(...parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(32);
  let state = 0x9e3779b9;
  let position = 0;
  for (const part of parts) {
    state = Math.imul(state ^ (part.length + 0x51), 0x85ebca6b) >>> 0;
    for (const byte of part) {
      state = Math.imul(state ^ byte, 0xc2b2ae35) >>> 0;
      state = (state ^ (state >>> 13)) >>> 0;
      out[position % 32] = (out[position % 32] ?? 0) ^ (state & 0xff);
      position += 1;
    }
  }
  for (let round = 0; round < 64; round += 1) {
    state = Math.imul(state ^ (out[round % 32] ?? 0), 0x27d4eb2d) >>> 0;
    out[round % 32] = (out[round % 32] ?? 0) ^ (state >>> 24);
  }
  return out;
}

interface StandIn extends HpkePrimitives<number> {
  readonly nonces: Uint8Array[];
}

/** A stand-in whose Diffie–Hellman is `dh` and whose AEAD tag is a mix. */
function standIn(dh: (privateKey: number, publicKey: Uint8Array) => Uint8Array): StandIn {
  let counter = 0;
  const nonces: Uint8Array[] = [];
  const tag = (key: Uint8Array, nonce: Uint8Array, aad: Uint8Array, pt: Uint8Array): Uint8Array =>
    mix(key, nonce, aad, pt).slice(0, 16);
  return {
    nonces,
    generateX25519KeyPair: () => {
      counter += 1;
      return Promise.resolve({ publicKey: new Uint8Array(32).fill(counter), privateKey: counter });
    },
    x25519: (privateKey, publicKey) => Promise.resolve(dh(privateKey, publicKey)),
    hmacSha256: (key, data) => Promise.resolve(mix(key, data)),
    aes128GcmSeal: (key, nonce, aad, plaintext) => {
      nonces.push(nonce.slice());
      const out = new Uint8Array(plaintext.length + 16);
      out.set(plaintext, 0);
      out.set(tag(key, nonce, aad, plaintext), plaintext.length);
      return Promise.resolve(out);
    },
    aes128GcmOpen: (key, nonce, aad, ciphertext) => {
      const plaintext = ciphertext.slice(0, ciphertext.length - 16);
      const expected = tag(key, nonce, aad, plaintext);
      const given = ciphertext.slice(ciphertext.length - 16);
      if (!expected.every((byte, index) => byte === given[index])) {
        return Promise.reject(new Error('tag'));
      }
      return Promise.resolve(plaintext);
    },
    randomBytes: (count) => {
      counter += 1;
      return new Uint8Array(count).fill(counter);
    },
    aes256GcmSeal: () => Promise.reject(new Error('the x25519 suite never runs AES-256')),
    aes256GcmOpen: () => Promise.reject(new Error('the x25519 suite never runs AES-256')),
  };
}

/**
 * A "Diffie–Hellman" that is symmetric in the two stand-in keys — a key pair
 * here is a counter and 32 copies of it — so both sides agree. Plumbing only.
 */
const workingDh = (privateKey: number, publicKey: Uint8Array): Uint8Array => {
  const other = publicKey[0] ?? 0;
  return mix(Uint8Array.of(Math.min(privateKey, other), Math.max(privateKey, other)));
};

const INFO = Uint8Array.of(1, 2, 3);

async function refusal(attempt: Promise<unknown>): Promise<HpkeError> {
  try {
    await attempt;
  } catch (error) {
    if (error instanceof HpkeError) return error;
    throw error;
  }
  throw new Error('the attempt was accepted');
}

describe('HPKE over a stand-in port — #1188', () => {
  describe('RFC 9180 §7.1.4: an all-zero shared secret', () => {
    it('is refused by the module on Encap even when the port returns the zeros', async () => {
      const port = standIn(() => new Uint8Array(32));
      const error = await refusal(setupBaseSender(port, new Uint8Array(32).fill(9), INFO));
      expect(error.reason).toBe('low-order-point');
    });

    it('is refused by the module on Decap even when the port returns the zeros', async () => {
      const port = standIn(() => new Uint8Array(32));
      const recipient = await port.generateX25519KeyPair();
      const error = await refusal(
        setupBaseRecipient(port, recipient, new Uint8Array(32).fill(9), INFO),
      );
      expect(error.reason).toBe('low-order-point');
    });

    it('passes on a port’s low-order refusal, as its contract says it throws one — #1198', async () => {
      const port = standIn(() => {
        throw new HpkeError('low-order-point', 'refused by the port');
      });
      const sender = await refusal(setupBaseSender(port, new Uint8Array(32).fill(9), INFO));
      expect(sender.reason).toBe('low-order-point');
      const recipient = await port.generateX25519KeyPair();
      const decap = await refusal(
        setupBaseRecipient(port, recipient, new Uint8Array(32).fill(9), INFO),
      );
      expect(decap.reason).toBe('low-order-point');
    });

    it('reports any other throw from the port as a refused key', async () => {
      const port = standIn(() => {
        throw new Error('OperationError');
      });
      const error = await refusal(setupBaseSender(port, new Uint8Array(32).fill(9), INFO));
      expect(error.reason).toBe('invalid-public-key');
      const other = standIn(() => {
        throw new HpkeError('open-failed', 'some other refusal');
      });
      const reported = await refusal(setupBaseSender(other, new Uint8Array(32).fill(9), INFO));
      expect(reported.reason).toBe('invalid-public-key');
    });
  });

  it('refuses a recipient key or an enc that is not 32 bytes, before asking the port', async () => {
    let asked = 0;
    const port = standIn((privateKey, publicKey) => {
      asked += 1;
      return workingDh(privateKey, publicKey);
    });
    const recipient = await port.generateX25519KeyPair();
    expect((await refusal(setupBaseSender(port, new Uint8Array(31), INFO))).reason).toBe(
      'invalid-public-key',
    );
    expect(
      (await refusal(setupBaseRecipient(port, recipient, new Uint8Array(33), INFO))).reason,
    ).toBe('invalid-public-key');
    expect(asked).toBe(0);
  });

  it('round-trips a request and its reply through the plumbing', async () => {
    const port = standIn(workingDh);
    const recipient = await port.generateX25519KeyPair();
    const sender = await setupBaseSender(port, recipient.publicKey, INFO);
    const opened = await setupBaseRecipient(port, recipient, sender.enc, INFO);
    const aad = Uint8Array.of(0xaa);
    expect(await opened.open(aad, await sender.seal(aad, Uint8Array.of(1, 2)))).toEqual(
      Uint8Array.of(1, 2),
    );

    const reply = await sealReply(port, opened);
    expect(reply.responseNonce).toHaveLength(HPKE_RESPONSE_NONCE_BYTES);
    const device = await openReply(port, sender, reply.responseNonce);
    expect(await device.open(aad, await reply.seal(aad, Uint8Array.of(3)))).toEqual(
      Uint8Array.of(3),
    );
  });

  it('refuses a response nonce that is not 16 bytes', async () => {
    const port = standIn(workingDh);
    const recipient = await port.generateX25519KeyPair();
    const sender = await setupBaseSender(port, recipient.publicKey, INFO);
    expect((await refusal(openReply(port, sender, new Uint8Array(12)))).reason).toBe(
      'invalid-length',
    );
  });

  it('refuses an export of no bytes or of more than 255 blocks', async () => {
    const port = standIn(workingDh);
    const recipient = await port.generateX25519KeyPair();
    const sender = await setupBaseSender(port, recipient.publicKey, INFO);
    expect((await refusal(sender.export(new Uint8Array(0), 0))).reason).toBe('invalid-length');
    expect((await refusal(sender.export(new Uint8Array(0), 255 * 32 + 1))).reason).toBe(
      'invalid-length',
    );
    expect(await sender.export(new Uint8Array(0), 255 * 32)).toHaveLength(255 * 32);
  });

  it('gives two seals started together two different nonces', async () => {
    const port = standIn(workingDh);
    const recipient = await port.generateX25519KeyPair();
    const sender = await setupBaseSender(port, recipient.publicKey, INFO);
    const aad = new Uint8Array(0);
    await Promise.all([sender.seal(aad, Uint8Array.of(1)), sender.seal(aad, Uint8Array.of(2))]);
    expect(port.nonces).toHaveLength(2);
    expect(port.nonces[0]).not.toEqual(port.nonces[1]);
  });

  it('raises at a lowered sequence limit rather than wrapping (RFC 9180 §5.2)', async () => {
    await expect(assertMessageLimitRaises(standIn(workingDh))).resolves.toBeUndefined();
  });
});

describe('the X-Wing suite’s plumbing, over a stand-in port — #3913, ADR 0109 D-1, D-3', () => {
  /** A stand-in whose AES-256 members are its AES-128 ones without the length check. */
  function wide(): StandIn & { readonly wideCalls: number[] } {
    const port = standIn(workingDh);
    const wideCalls: number[] = [];
    return {
      ...port,
      wideCalls,
      aes256GcmSeal: (key, nonce, aad, plaintext) => {
        wideCalls.push(key.length);
        return port.aes128GcmSeal(key, nonce, aad, plaintext);
      },
      aes256GcmOpen: (key, nonce, aad, ciphertext) => {
        wideCalls.push(key.length);
        return port.aes128GcmOpen(key, nonce, aad, ciphertext);
      },
    };
  }
  /** A stand-in X-Wing whose secret is a mix of the key, so both sides agree. */
  const encapsulator = (accept = true): XWingEncapsulator => ({
    xwingEncapsulate: (publicKey) =>
      accept
        ? Promise.resolve({
            enc: new Uint8Array(XWING_ENC_BYTES).fill(7),
            sharedSecret: mix(publicKey),
          })
        : Promise.reject(new Error('refused')),
  });
  const genuine = fromHex(XWING_DRAFT_VECTORS[0]?.pk ?? '', 'pk');

  it('names its suite_id as the ten bytes 48 50 4b 45 64 7a 00 01 00 02, and Nk 32', () => {
    expect(toHex(HPKE_SUITES.xwing.suiteId)).toBe('48504b45647a00010002');
    expect(HPKE_SUITES.xwing.nk).toBe(32);
    expect(toHex(HPKE_SUITES.x25519.suiteId)).toBe('48504b45002000010001');
    expect(HPKE_SUITES.x25519.nk).toBe(16);
  });

  it('seals with a 32-byte AES-256 key, and its reply with a 32-byte response nonce', async () => {
    const port = wide();
    const sender = await setupXWingSender(port, encapsulator(), genuine, INFO);
    expect(sender.suite).toBe('xwing');
    const recipient = await setupXWingRecipient(
      port,
      { xwingDecapsulate: () => Promise.resolve(mix(genuine)) },
      0,
      sender.enc,
      INFO,
    );
    const aad = Uint8Array.of(9);
    const opened = await recipient.open(aad, await sender.seal(aad, Uint8Array.of(1, 2)));
    expect(opened).toEqual(Uint8Array.of(1, 2));
    const reply = await sealReply(port, recipient);
    expect(reply.responseNonce).toHaveLength(32);
    const replyCt = await reply.seal(aad, Uint8Array.of(3));
    expect(await (await openReply(port, sender, reply.responseNonce)).open(aad, replyCt)).toEqual(
      Uint8Array.of(3),
    );
    expect(new Set(port.wideCalls)).toEqual(new Set([32]));
    // A 16-byte response nonce, the x25519 suite's, is not this suite's.
    expect((await refusal(openReply(port, sender, new Uint8Array(16)))).reason).toBe(
      'invalid-length',
    );
  });

  it('refuses a malformed ML-KEM half itself, even from a port that would encapsulate to it', async () => {
    const malformed = malformedXWingPublicKey();
    expect(isWellFormedXWingPublicKey(genuine)).toBe(true);
    expect(isWellFormedXWingPublicKey(malformed)).toBe(false);
    expect(isWellFormedXWingPublicKey(genuine.slice(0, 1215))).toBe(false);
    expect((await refusal(setupXWingSender(wide(), encapsulator(), malformed, INFO))).reason).toBe(
      'invalid-public-key',
    );
    expect(
      (await refusal(setupXWingSender(wide(), encapsulator(false), genuine, INFO))).reason,
    ).toBe('invalid-public-key');
  });

  it('passes on an X-Wing that could not be loaded as it is, never as a refused key (#3950)', async () => {
    const unavailable: XWingEncapsulator = {
      xwingEncapsulate: () => Promise.reject(new XWingUnavailableError()),
    };
    const failed = await setupXWingSender(wide(), unavailable, genuine, INFO).then(
      () => undefined,
      (error: unknown) => error,
    );
    expect(failed).toBeInstanceOf(XWingUnavailableError);
    expect(failed).not.toBeInstanceOf(HpkeError);
    expect((failed as Error).message).not.toMatch(/refused/);
  });

  it('accepts every coefficient up to q − 1 and checks no X25519 half (ADR 0109 D-3 item 2)', () => {
    const edge = genuine.slice();
    // 3328 = 0xd00 in the first coefficient: the largest reduced value.
    edge[0] = 0x00;
    edge[1] = ((edge[1] ?? 0) & 0xf0) | 0x0d;
    expect(isWellFormedXWingPublicKey(edge)).toBe(true);
    edge[0] = 0x01; // 3329, not reduced
    expect(isWellFormedXWingPublicKey(edge)).toBe(false);
    // The X25519 half all zeros: the draft specifies no check, so none is made.
    const zeroX = genuine.slice();
    zeroX.fill(0, 1184);
    expect(isWellFormedXWingPublicKey(zeroX)).toBe(true);
  });

  it('derives the reply from Export("oyl response v1", 32): Nk of AES-256 (ADR 0109 D-1)', async () => {
    const asked: number[] = [];
    const request = {
      suite: 'xwing' as const,
      enc: new Uint8Array(XWING_ENC_BYTES),
      export: (_context: Uint8Array, length: number) => {
        asked.push(length);
        return Promise.resolve(new Uint8Array(length));
      },
    };
    const keys = await replyKeys(wide(), request, new Uint8Array(32), HPKE_RESPONSE_LABEL);
    expect(asked).toEqual([32]);
    expect(keys.key).toHaveLength(32);
    expect(keys.baseNonce).toHaveLength(12);
  });

  it('refuses an enc that is not 1,120 bytes before any Decaps', async () => {
    let called = false;
    const kem = {
      xwingDecapsulate: () => {
        called = true;
        return Promise.resolve(new Uint8Array(32));
      },
    };
    expect(
      (await refusal(setupXWingRecipient(wide(), kem, 0, new Uint8Array(32), INFO))).reason,
    ).toBe('invalid-public-key');
    expect(called).toBe(false);
  });
});
