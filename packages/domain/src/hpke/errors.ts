// SPDX-License-Identifier: Apache-2.0

/**
 * Why an HPKE operation refused (#1188).
 *
 * - `invalid-public-key` — a recipient key or an `enc` that is not 32 bytes,
 *   or that the platform's X25519 refused for any reason but the next one.
 * - `low-order-point` — the Diffie–Hellman output was all zeros (RFC 9180
 *   §7.1.4): the public key is a small-order point. Either the module saw the
 *   zeros or the port refused them, as its contract says it must (#1198).
 * - `open-failed` — the ciphertext, the AAD or the sequence number is not the
 *   one it was sealed with. Deliberately one reason for all three: the AEAD
 *   cannot tell them apart and neither should a caller.
 * - `message-limit` — the context's sequence number is at its limit (RFC 9180
 *   §5.2). It never wraps.
 * - `invalid-length` — an export, a nonce or another length the suite fixes
 *   was asked for at a size it does not have.
 *
 * **No message carries a key, a secret or a plaintext byte**, for the reason
 * `identity/errors.ts` gives.
 */
export type HpkeRefusal =
  'invalid-public-key' | 'low-order-point' | 'open-failed' | 'message-limit' | 'invalid-length';

/** Raised by every HPKE operation that refuses. */
export class HpkeError extends Error {
  readonly reason: HpkeRefusal;

  constructor(reason: HpkeRefusal, message: string) {
    super(message);
    this.name = 'HpkeError';
    this.reason = reason;
  }
}

/**
 * The X-Wing implementation itself could not be had (#3950): on the device,
 * the library's chunk failed to load (a dropped network, an app updated
 * under the page). Not a refusal of any key, so it is not an
 * {@link HpkeError}: `setupXWingSender` passes it on as it is, where every
 * other failure of `Encaps` is `invalid-public-key`. An
 * `XWingEncapsulator` throws it for that case alone; the next attempt may
 * load the library again.
 */
export class XWingUnavailableError extends Error {
  constructor() {
    super('the X-Wing library could not be loaded: try again');
    this.name = 'XWingUnavailableError';
  }
}
