// SPDX-License-Identifier: Apache-2.0

/**
 * **The one client port file for X-Wing** (#3913, ADR 0109 D-2): the device's
 * MLKEM768-X25519 encapsulation, from `@noble/post-quantum`'s
 * `ml_kem768_x25519`, on every platform.
 *
 * ## The owner's six conditions (ADR 0109 D-2, Q2), and where each is held
 *
 * 1. The three packages (`@noble/post-quantum`, and the two it depends on,
 *    `@noble/curves` and `@noble/hashes`) are pinned exactly in
 *    `packages/store/package.json`; a bump is a security change, read as a
 *    source diff. ADR 0109 D-2 named four: `@noble/post-quantum` 0.8.0
 *    stopped depending on `@noble/ciphers`, and that pin went with the ADR's
 *    amendment of 2026-12-23 (#4735).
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
 * ## One module of the library is imported, and only what it runs is checked
 *
 * `@noble/post-quantum/hybrid.js`, for `ml_kem768_x25519`. What that export
 * runs is what the vectors in `hpke-xwing.test.ts` check on every test run.
 * The three packages hold far more (signatures, other curves, other hashes):
 * all of it installed and pinned, none of it checked here. **A module of
 * these packages that is not loaded today must be read and tested before
 * anything imports it.** So must an export that module imports and X-Wing
 * does not use, SHA-256 and the NIST curves among them. Only this file could
 * import either (condition 2), and `apps/web/tools/noble-pins.test.ts` fails
 * when the specifiers it imports change.
 *
 * ## Loaded only when a sealed request is made
 *
 * The library is imported dynamically, on the first encapsulation, so its
 * chunk is not in the app's first load. The chunk is 20.3 KB gzipped with
 * `@noble/post-quantum` 0.8.1 (#4651; ADR 0109 D-6 as amended on
 * 2026-12-23). An import that FAILS — a chunk the network dropped — is not
 * kept (#3935): the next encapsulation imports again, rather than every
 * `v: 2` request failing until the app is reloaded ({@link loadOnce}).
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
