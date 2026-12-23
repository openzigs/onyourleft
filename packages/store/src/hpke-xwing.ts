// SPDX-License-Identifier: Apache-2.0

/**
 * **The one client port file for X-Wing** (#3913, ADR 0109 D-2): the device's
 * MLKEM768-X25519 encapsulation, from `@noble/post-quantum`'s
 * `ml_kem768_x25519`, on every platform.
 *
 * ## The owner's six conditions (ADR 0109 D-2, Q2), and where each is held
 *
 * 1. The four packages (`@noble/post-quantum`, `@noble/curves`,
 *    `@noble/hashes`, `@noble/ciphers`) are pinned exactly in
 *    `packages/store/package.json`; a bump is a security change, read as a
 *    source diff. Since `@noble/post-quantum` 0.8.0 the library no longer
 *    depends on `@noble/ciphers`, so nothing loads that one (#4651); its pin
 *    stays while ADR 0109 D-2 names four.
 * 2. **This is the only file that imports the library**, statically or
 *    dynamically, and nothing in `apps/instance` does: `eslint.config.js`
 *    §`NOBLE_IMPORT_FILE` refuses it anywhere else.
 * 3. `hpke-xwing.test.ts` shows production encapsulation draws from
 *    `crypto.getRandomValues`, and that two encapsulations to one key differ.
 * 4. **No "use the platform when it has it" branch.** Every device runs this
 *    until the platforms ship X-Wing and a later change replaces the file
 *    whole (#3916).
 * 5. A phone measurement before phase 2 (the owner's, ADR 0109 D-7).
 * 6. The removal issue is #3916.
 *
 * ## Why the device may use an unaudited, not-constant-time library
 *
 * It only ENCAPSULATES. The secret it handles is the request's ephemeral one,
 * used once and dropped (ADR 0047 D-2); the instance's long-lived private key
 * is only ever used by Node's native code on the box.
 *
 * ## Loaded only when a sealed request is made
 *
 * The library is imported dynamically, on the first encapsulation, so the
 * ~20 KB gzipped it costs is not in the app's first load (about 17 KB when
 * ADR 0109 D-6 measured 0.7.1; 20.3 KB with 0.8.1, #4651). An import
 * that FAILS — a chunk the network dropped — is not kept (#3935): the next
 * encapsulation imports again, rather than every `v: 2` request failing until
 * the app is reloaded ({@link loadOnce}).
 *
 * ## What is test-only here
 *
 * {@link xwingKemTesting} — keygen from a seed, deterministic encapsulation
 * and decapsulation, which the published vectors need — lives in this file
 * because no other file may import the library, and `src/index.ts` does not
 * export it (`hpke-xwing.test.ts` holds that, #3950). **`eslint.config.js`
 * §`HPKE_XWING_IMPORT_RESTRICTIONS` refuses an import of this module from
 * anything but `src/index.ts` or a test** (#3935) — statically, re-exported
 * or dynamically — so deterministic encapsulation cannot reach production
 * code by an import. Not from test support either (#3950): a `*-testing.ts`
 * module is imported by harnesses and tools that are not tests, and could
 * hand it on. `apps/web/tools/package-src-imports.test.ts` holds the rule.
 */

import {
  XWingUnavailableError,
  type XWingEncapsulator,
  type XWingKeyPair,
} from '@onyourleft/domain';

type XWing = (typeof import('@noble/post-quantum/hybrid.js'))['ml_kem768_x25519'];

/**
 * `load`, run on the first call and its result kept for every later one —
 * unless it FAILED (#3935): a rejected load is forgotten, so the next call
 * runs it again. Calls made while a load is in flight share it.
 */
export function loadOnce<T>(load: () => Promise<T>): () => Promise<T> {
  let loading: Promise<T> | undefined;
  return () => {
    loading ??= load().catch((error: unknown) => {
      loading = undefined;
      throw error;
    });
    return loading;
  };
}

/** The library, imported on first use and kept once it has loaded. */
const xwing: () => Promise<XWing> = loadOnce(() =>
  import('@noble/post-quantum/hybrid.js').then((module) => module.ml_kem768_x25519),
);

/**
 * X-Wing `Encaps` over the library `load` gives: a fresh encapsulation from
 * the platform's randomness every call (`crypto.getRandomValues`, through the
 * library's `randomBytes`). Throws for a public key the library refuses, a
 * malformed ML-KEM half included (FIPS 203 §7.2); the HPKE module checks that
 * too. A `load` that fails is `XWingUnavailableError` (#3950), never a refused
 * key.
 */
export function xwingEncapsulatorOver(load: () => Promise<XWing>): XWingEncapsulator {
  return {
    async xwingEncapsulate(publicKey) {
      let kem: XWing;
      try {
        kem = await load();
      } catch {
        throw new XWingUnavailableError();
      }
      const { cipherText, sharedSecret } = kem.encapsulate(publicKey);
      return { enc: cipherText, sharedSecret };
    },
  };
}

/** The device's X-Wing `Encaps`, over the library imported on first use. */
export const webXWingEncapsulator: XWingEncapsulator = xwingEncapsulatorOver(xwing);

/**
 * Test support: what the published vectors need and production never does.
 * Never exported from `src/index.ts`.
 */
export const xwingKemTesting = {
  /** The key pair a 32-byte seed makes; the private half is the seed itself. */
  async keyPairFromSeed(seed: Uint8Array): Promise<XWingKeyPair<Uint8Array>> {
    const { publicKey, secretKey } = (await xwing()).keygen(seed);
    return { publicKey, privateKey: secretKey };
  },
  /** X-Wing `Decaps` with the seed as the private key. */
  async xwingDecapsulate(privateKey: Uint8Array, enc: Uint8Array): Promise<Uint8Array> {
    return (await xwing()).decapsulate(enc, privateKey);
  },
  /** Deterministic `Encaps` from a 64-byte `eseed`, as the vectors give it. */
  async encapsulateDerandomized(
    publicKey: Uint8Array,
    eseed: Uint8Array,
  ): Promise<{ readonly enc: Uint8Array; readonly sharedSecret: Uint8Array }> {
    const { cipherText, sharedSecret } = (await xwing()).encapsulate(publicKey, eseed);
    return { enc: cipherText, sharedSecret };
  },
};
