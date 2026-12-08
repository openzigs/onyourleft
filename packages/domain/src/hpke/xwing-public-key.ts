// SPDX-License-Identifier: Apache-2.0

/**
 * Whether bytes are a well-formed X-Wing public key (#3913, ADR 0109 D-3 item
 * 2): a module of its own so that the key statement's parser
 * (`identity/instance-key-statement.ts`) can ask without importing `hpke.ts`,
 * which `eslint.config.js` keeps to three modules.
 */

/** X-Wing's `Npk`: an ML-KEM-768 encapsulation key (1,184 bytes) and an X25519 key. */
export const XWING_PUBLIC_KEY_BYTES = 1216;
/** The ML-KEM-768 encapsulation key's `ByteEncode12` part: 3 polynomials of 384 bytes. */
const MLKEM768_T_BYTES = 1152;
/** ML-KEM's modulus q (FIPS 203). */
const MLKEM_Q = 3329;

/**
 * Whether `publicKey` is a well-formed X-Wing public key: 1,216 bytes, and an
 * ML-KEM-768 half whose every 12-bit coefficient is below q = 3329 (FIPS 203
 * §7.2, `ByteEncode12(ByteDecode12(ek)) == ek`).
 *
 * **No X25519 check**, on purpose (ADR 0109 D-3 item 2): the X-Wing draft
 * specifies none, unlike DHKEM's all-zero check, because its combiner hashes
 * the ML-KEM secret with the X25519 one; what carries X-Wing's security when
 * X25519 contributes nothing is the ML-KEM half. Do not add one.
 */
export function isWellFormedXWingPublicKey(publicKey: Uint8Array): boolean {
  if (publicKey.length !== XWING_PUBLIC_KEY_BYTES) return false;
  for (let at = 0; at < MLKEM768_T_BYTES; at += 3) {
    const b0 = publicKey[at] as number;
    const b1 = publicKey[at + 1] as number;
    const b2 = publicKey[at + 2] as number;
    if ((b0 | ((b1 & 0x0f) << 8)) >= MLKEM_Q) return false;
    if (((b1 >> 4) | (b2 << 4)) >= MLKEM_Q) return false;
  }
  return true;
}
