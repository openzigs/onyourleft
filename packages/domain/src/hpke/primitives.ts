// SPDX-License-Identifier: Apache-2.0

/**
 * The seam between HPKE, which lives here, and the primitives it is built
 * from, which cannot (#1188, ADR 0047 D-3).
 *
 * This is `identity/seam.ts`'s shape again: this package owns the algorithm —
 * RFC 9180's key schedule, `Seal`, `Open`, `Export`, the sequence counter and
 * the reply derivation of ADR 0047 D-2 — and cannot name `crypto`, so the
 * caller injects the primitive. ADR 0047 D-3 gave the port **exactly six
 * members**; ADR 0109 D-3 (#3913) changed that rule, and only by the second
 * suite: two AES-256-GCM members ({@link HpkePrimitives.aes256GcmSeal},
 * {@link HpkePrimitives.aes256GcmOpen}) for its AEAD, and the X-Wing KEM in
 * two halves of its own — {@link XWingEncapsulator} (the device's, and the
 * instance's in tests) and {@link XWingRecipientKem} (the instance's only).
 * Nothing else may join: each member is a place two platforms can disagree,
 * and a published vector is what proves they do not.
 *
 * HKDF is not a member. WebCrypto's HKDF fuses Extract and Expand, and RFC
 * 9180's `LabeledExtract` and `LabeledExpand` are called separately with a PRK
 * carried between them, so both are built here on {@link HpkePrimitives.hmacSha256}
 * (RFC 5869 §2.2, §2.3).
 *
 * The two implementations are `packages/store/src/hpke-web-crypto.ts` (the
 * client) and `apps/instance/src/auth/crypto.ts` (the instance). Both are
 * `crypto.subtle`; neither names `node:crypto` (ADR 0037 D-2, `workerd`).
 *
 * @typeParam PrivateKey - the implementation's private-key handle. This
 * package never looks inside it, so a WebCrypto implementation hands back a
 * non-extractable `CryptoKey` and the private half never exists as bytes.
 */

/** An X25519 key pair: the raw 32-byte public key, and an opaque private half. */
export interface X25519KeyPair<PrivateKey> {
  /** The raw 32-byte public key (RFC 7748 §5). Safe to publish. */
  readonly publicKey: Uint8Array;
  /** The implementation's handle. Never bytes this package can read. */
  readonly privateKey: PrivateKey;
}

/** The primitives HPKE is assembled from: ADR 0047's six and ADR 0109's AES-256-GCM. */
export interface HpkePrimitives<PrivateKey> {
  /** 1. A fresh X25519 key pair, from the platform's own randomness. */
  generateX25519KeyPair(): Promise<X25519KeyPair<PrivateKey>>;

  /**
   * 2. X25519 (RFC 7748 §5): the 32-byte shared secret of `privateKey` and the
   * raw `publicKey`.
   *
   * **Contract: it must throw rather than return an all-zero output** (RFC
   * 9180 §7.1.4), which is what a low-order public key produces. WebCrypto's
   * Secure Curves `deriveBits` is specified to throw there; an implementation
   * checks the bytes as well, and the HPKE module checks them a third time, so
   * the rule does not rest on any one platform implementing one line.
   *
   * **That refusal is an `HpkeError` whose reason is `low-order-point`**
   * (#1198), so the module can tell it from a key the platform would not
   * import, which may be any other throw and is reported as
   * `invalid-public-key`. A WebCrypto implementation turns `deriveBits`'
   * `OperationError` into it.
   */
  x25519(privateKey: PrivateKey, publicKey: Uint8Array): Promise<Uint8Array>;

  /** 3. HMAC-SHA-256 (RFC 2104). `key` is never empty: the module never asks. */
  hmacSha256(key: Uint8Array, data: Uint8Array): Promise<Uint8Array>;

  /**
   * 4. AES-128-GCM encryption with a 16-byte tag: the ciphertext followed by
   * the tag. Must refuse a key that is not 16 bytes, rather than quietly
   * running AES-256.
   */
  aes128GcmSeal(
    key: Uint8Array,
    nonce: Uint8Array,
    aad: Uint8Array,
    plaintext: Uint8Array,
  ): Promise<Uint8Array>;

  /** 5. AES-128-GCM decryption. **Throws** when the tag does not verify. */
  aes128GcmOpen(
    key: Uint8Array,
    nonce: Uint8Array,
    aad: Uint8Array,
    ciphertext: Uint8Array,
  ): Promise<Uint8Array>;

  /** 6. `count` bytes from a cryptographically secure generator. */
  randomBytes(count: number): Uint8Array;

  /**
   * 7. AES-256-GCM encryption with a 16-byte tag (ADR 0109 D-1). Must refuse a
   * key that is not 32 bytes, rather than quietly running AES-128.
   */
  aes256GcmSeal(
    key: Uint8Array,
    nonce: Uint8Array,
    aad: Uint8Array,
    plaintext: Uint8Array,
  ): Promise<Uint8Array>;

  /** 8. AES-256-GCM decryption. **Throws** when the tag does not verify. */
  aes256GcmOpen(
    key: Uint8Array,
    nonce: Uint8Array,
    aad: Uint8Array,
    ciphertext: Uint8Array,
  ): Promise<Uint8Array>;
}

/** What X-Wing's `Encaps` gives: the 32-byte shared secret and the 1,120-byte ciphertext. */
export interface XWingEncapsulation {
  readonly sharedSecret: Uint8Array;
  /** The ciphertext, which HPKE sends as `enc`. */
  readonly enc: Uint8Array;
}

/**
 * X-Wing's sending half (ADR 0109 D-2, D-3): MLKEM768-X25519, KEM `0x647a`.
 *
 * The device's comes from `@onyourleft/store`'s one client port file
 * (`hpke-xwing.ts`, `@noble/post-quantum`); the instance's from Node's
 * WebCrypto (`apps/instance/src/auth/crypto.ts`). Neither name reaches this
 * package.
 */
export interface XWingEncapsulator {
  /**
   * X-Wing `Encaps` to a 1,216-byte public key, from the platform's own
   * randomness: a fresh encapsulation every call.
   *
   * **Contract: it must refuse a public key whose ML-KEM-768 half fails FIPS
   * 203 §7.2's encapsulation-key check** (a coefficient not reduced modulo q).
   * The HPKE module checks it too ({@link HpkePrimitives} is not trusted with
   * it alone), and the X-Wing draft specifies no X25519 check, so neither is
   * added here.
   *
   * When the implementation itself cannot be had (a library that failed to
   * load), it throws `XWingUnavailableError` and nothing else (#3950), so the
   * failure is not reported as a refused key.
   */
  xwingEncapsulate(publicKey: Uint8Array): Promise<XWingEncapsulation>;
}

/** An X-Wing key pair: the 1,216-byte public key, and an opaque private half. */
export interface XWingKeyPair<PrivateKey> {
  readonly publicKey: Uint8Array;
  readonly privateKey: PrivateKey;
}

/** X-Wing's receiving half: the instance's only (ADR 0109 D-2). */
export interface XWingRecipientKem<PrivateKey> {
  /** A fresh X-Wing key pair, from the platform's own randomness. */
  generateXWingKeyPair(): Promise<XWingKeyPair<PrivateKey>>;
  /**
   * X-Wing `Decaps` of a 1,120-byte ciphertext. ML-KEM rejects implicitly: a
   * ciphertext that is not the one sent gives another secret, not a throw, so
   * a tampered `enc` is refused by the AEAD after it (ADR 0109 D-3 item 6).
   */
  xwingDecapsulate(privateKey: PrivateKey, enc: Uint8Array): Promise<Uint8Array>;
}
