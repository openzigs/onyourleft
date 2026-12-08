// SPDX-License-Identifier: Apache-2.0

/**
 * The device's X-Wing (`hpke-xwing.ts`, `@noble/post-quantum`) and the
 * client's AES-256-GCM, against ADR 0109 D-3's gate (#3913): both drafts'
 * KEM vectors, the malformed public key, the HPKE-PQ key schedule with `Nk`
 * 32, RFC 9180 A.6's AES-256-GCM, Go's vector for the production suite, and
 * D-2 condition 3 — production encapsulation draws from
 * `crypto.getRandomValues`, and two encapsulations to one key differ.
 *
 * The instance's Node WebCrypto is held to the same assertions, and run
 * against this file's, in `apps/instance/src/auth/hpke.test.ts`.
 */

import {
  assertGoXWingAes256,
  assertHpkePqXWingKeySchedule,
  assertMalformedXWingKeyRefused,
  assertRfc9180A6Aead,
  assertXWingKemVectors,
  XWING_DRAFT_VECTORS,
} from '@onyourleft/domain/hpke-testing';
import { fromHex, setupXWingSender, XWingUnavailableError } from '@onyourleft/domain';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { webCryptoHpkePrimitives } from './hpke-web-crypto';
import {
  loadOnce,
  webXWingEncapsulator,
  xwingEncapsulatorOver,
  xwingKemTesting,
} from './hpke-xwing';
import * as storeIndex from './index';
import * as storeTesting from './testing/index';

const port = webCryptoHpkePrimitives;

afterEach(() => {
  vi.restoreAllMocks();
});

describe('the device’s X-Wing — #3913, ADR 0109 D-2, D-3', () => {
  it('reproduces both drafts’ vectors: the public key from the seed, Decaps, and deterministic Encaps', async () => {
    await expect(assertXWingKemVectors(xwingKemTesting)).resolves.toEqual({ checked: 13 });
  });

  it('refuses a 1,216-byte public key whose ML-KEM half is not reduced modulo q', async () => {
    await expect(
      assertMalformedXWingKeyRefused(port, webXWingEncapsulator),
    ).resolves.toBeUndefined();
  });

  it('reproduces the HPKE-PQ 0x647a/0x0001/0x0003 key schedule with Nk 32, and no ChaCha20', async () => {
    await expect(assertHpkePqXWingKeySchedule(port, xwingKemTesting)).resolves.toBeUndefined();
  });

  it('opens Go crypto/hpke’s vector for the production suite 0x647a/0x0001/0x0002', async () => {
    await expect(assertGoXWingAes256(port, xwingKemTesting)).resolves.toBeUndefined();
  });

  it('production encapsulation draws its randomness from crypto.getRandomValues (D-2 condition 3)', async () => {
    const draws = vi.spyOn(globalThis.crypto, 'getRandomValues');
    const pk = fromHex(XWING_DRAFT_VECTORS[0]?.pk ?? '', 'pk');
    await webXWingEncapsulator.xwingEncapsulate(pk);
    const drawn = draws.mock.calls.reduce(
      (total, [array]) => total + ((array as ArrayBufferView | null)?.byteLength ?? 0),
      0,
    );
    expect(drawn).toBeGreaterThanOrEqual(64);
  });

  it('two encapsulations to one key differ in enc and in the shared secret', async () => {
    const pk = fromHex(XWING_DRAFT_VECTORS[1]?.pk ?? '', 'pk');
    const first = await webXWingEncapsulator.xwingEncapsulate(pk);
    const second = await webXWingEncapsulator.xwingEncapsulate(pk);
    expect(first.enc).toHaveLength(1120);
    expect(first.sharedSecret).toHaveLength(32);
    expect(first.enc).not.toEqual(second.enc);
    expect(first.sharedSecret).not.toEqual(second.sharedSecret);
  });
});

describe('the library’s lazy import — #3935', () => {
  it('is kept once it loads, shared while in flight, and imported again after a failure', async () => {
    const load = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new Error('the chunk did not load'))
      .mockResolvedValue('the library');
    const library = loadOnce(load);
    await expect(library()).rejects.toThrow('the chunk did not load');
    // Not memoised: the next call imports again, rather than failing until a reload.
    const [a, b] = await Promise.all([library(), library()]);
    expect([a, b]).toEqual(['the library', 'the library']);
    await expect(library()).resolves.toBe('the library');
    expect(load).toHaveBeenCalledTimes(2);
  });
});

describe('what the package exports — #3950', () => {
  it('exports the production encapsulator and never the deterministic test support, from either entry', () => {
    expect(Object.keys(storeIndex)).toContain('webXWingEncapsulator');
    for (const entry of [storeIndex, storeTesting]) {
      expect(Object.keys(entry)).not.toContain('xwingKemTesting');
      expect(Object.keys(entry)).not.toContain('xwingEncapsulatorOver');
      expect(Object.values(entry)).not.toContain(xwingKemTesting);
    }
  });
});

describe('a library that does not load — #3950', () => {
  it('is XWingUnavailableError, never a refused public key, through the HPKE sender too', async () => {
    const unavailable = xwingEncapsulatorOver(() =>
      Promise.reject(new TypeError('Failed to fetch dynamically imported module')),
    );
    const pk = fromHex(XWING_DRAFT_VECTORS[0]?.pk ?? '', 'pk');
    await expect(unavailable.xwingEncapsulate(pk)).rejects.toBeInstanceOf(XWingUnavailableError);
    const failed = await setupXWingSender(port, unavailable, pk, new Uint8Array(1)).then(
      () => undefined,
      (error: unknown) => error,
    );
    expect(failed).toBeInstanceOf(XWingUnavailableError);
    expect((failed as Error).message).not.toMatch(/refused/);
  });
});

describe('the client’s AES-256-GCM — #3913, ADR 0109 D-3 item 4', () => {
  it('reproduces RFC 9180 A.6.1.1’s encryptions from its own key and base nonce', async () => {
    await expect(assertRfc9180A6Aead(port)).resolves.toBeUndefined();
  });

  it('refuses a 16-byte key rather than running AES-128, and AES-128 refuses a 32-byte one', async () => {
    const nonce = new Uint8Array(12);
    const none = new Uint8Array(0);
    await expect(port.aes256GcmSeal(new Uint8Array(16), nonce, none, none)).rejects.toThrow(
      RangeError,
    );
    await expect(port.aes128GcmSeal(new Uint8Array(32), nonce, none, none)).rejects.toThrow(
      RangeError,
    );
  });
});
