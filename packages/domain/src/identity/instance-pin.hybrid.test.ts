// SPDX-License-Identifier: Apache-2.0

/**
 * The device's half of ADR 0109 D-4 and D-5 (#3913): the `oyl-instance-key-v2`
 * statement, the card's hybrid-required flag, and the no-going-back record
 * kept **per statement purpose**. Signatures are this package's stand-in
 * (`testing.ts`), as in `instance-pin.test.ts`.
 */

import { describe, expect, it } from 'vitest';

import { malformedXWingPublicKey, XWING_DRAFT_VECTORS } from '../hpke/hpke-testing';
import { fromHex, toHex } from './hex';
import {
  INSTANCE_CARD_HYBRID_SUFFIX,
  INSTANCE_HYBRID_KEM,
  INSTANCE_HYBRID_KEY_PURPOSE,
  INSTANCE_KEY_PURPOSE,
  instanceCard,
  instanceHybridKeyStatementBytes,
  instanceIdentityFingerprint,
  instanceKeyId,
  instanceKeyStatementBytes,
  parseInstanceHybridKeyStatement,
  parseInstanceKeyStatement,
  type InstanceHybridKeyStatement,
  type InstanceKeyStatement,
} from './instance-key-statement';
import {
  judgeInstanceKeys,
  NO_KEY_TRUST,
  parseInstanceCard,
  type InstanceKeyTrust,
} from './instance-pin';
import { stubPublicKey, stubSha256, stubSigningKey, stubVerifier } from './testing';

const ORIGIN = 'https://ride.example';
const T0 = 1_790_000_000;
const HOUR = 3600;
const IDENTITY = 'identity';

const xwingKey = (index: number): Uint8Array => fromHex(XWING_DRAFT_VECTORS[index]?.pk ?? '', 'pk');

async function classical(label: string, serial: number): Promise<InstanceKeyStatement> {
  const key = stubPublicKey(label);
  return {
    purpose: INSTANCE_KEY_PURPOSE,
    instanceOrigin: ORIGIN,
    keyId: await instanceKeyId(stubSha256, key),
    encryptionKey: toHex(key),
    serial,
    notBefore: serial,
    issuedAt: T0,
    notAfter: T0 + 48 * HOUR,
  };
}

async function hybrid(key: Uint8Array, serial: number): Promise<InstanceHybridKeyStatement> {
  return {
    purpose: INSTANCE_HYBRID_KEY_PURPOSE,
    kem: INSTANCE_HYBRID_KEM,
    instanceOrigin: ORIGIN,
    keyId: await instanceKeyId(stubSha256, key),
    encryptionKey: toHex(key),
    serial,
    notBefore: serial,
    issuedAt: T0,
    notAfter: T0 + 48 * HOUR,
  };
}

async function signedAny(statement: InstanceKeyStatement | InstanceHybridKeyStatement) {
  const bytes =
    statement.purpose === INSTANCE_HYBRID_KEY_PURPOSE
      ? instanceHybridKeyStatementBytes(statement)
      : instanceKeyStatementBytes(statement);
  return { statement, signature: toHex(await stubSigningKey(IDENTITY).sign(bytes)) };
}

async function judge(
  statements: readonly (InstanceKeyStatement | InstanceHybridKeyStatement)[],
  trust: InstanceKeyTrust = NO_KEY_TRUST,
) {
  return judgeInstanceKeys({
    served: {
      identityKey: toHex(stubPublicKey(IDENTITY)),
      statements: await Promise.all(statements.map(signedAny)),
      endorsements: [],
    },
    origin: ORIGIN,
    pin: await instanceIdentityFingerprint(stubSha256, ORIGIN, toHex(stubPublicKey(IDENTITY))),
    trust,
    now: T0 + HOUR,
    sha256: stubSha256,
    verifier: stubVerifier,
  });
}

describe('the hybrid key statement — #3913, ADR 0109 D-4', () => {
  it('parses the nine members, and an app older than the build cannot parse it', async () => {
    const statement = await hybrid(xwingKey(0), T0);
    expect(parseInstanceHybridKeyStatement({ ...statement })).toEqual(statement);
    // The old parser refuses the purpose: an old device skips the statement.
    expect(parseInstanceKeyStatement({ ...statement })).toBeUndefined();
    expect(parseInstanceHybridKeyStatement({ ...statement, kem: 'X25519' })).toBeUndefined();
    const withoutKem: Record<string, unknown> = { ...statement };
    delete withoutKem.kem;
    expect(parseInstanceHybridKeyStatement(withoutKem)).toBeUndefined();
  });

  it('refuses a statement whose 1,216-byte key has an ML-KEM half not reduced modulo q (D-3 item 2)', async () => {
    const statement = await hybrid(malformedXWingPublicKey(), T0);
    expect(parseInstanceHybridKeyStatement({ ...statement })).toBeUndefined();
    // Signed by the pinned key and all: it still never verifies.
    const verdict = await judge([await classical('enc-1', T0), statement]);
    expect(verdict.kind).toBe('trusted');
    if (verdict.kind !== 'trusted') return;
    expect(verdict.hybrid).toBeUndefined();
    expect(verdict.hybridSeen).toBe(false);
  });
});

describe('no going back, per statement purpose — #3913, ADR 0109 D-4', () => {
  it('trusts the hybrid key at the SAME serial as the classical key the device already recorded', async () => {
    const first = await judge([await classical('enc-1', T0)]);
    expect(first.kind).toBe('trusted');
    if (first.kind !== 'trusted') return;
    expect(first.hybridSeen).toBe(false);
    const second = await judge(
      [await classical('enc-1', T0), await hybrid(xwingKey(0), T0)],
      first.trust,
    );
    expect(second.kind).toBe('trusted');
    if (second.kind !== 'trusted') return;
    expect(second.statement.keyId).toBe(first.statement.keyId);
    expect(second.hybrid?.encryptionKey).toBe(toHex(xwingKey(0)));
    expect(second.hybridSeen).toBe(true);
    expect(second.trust.hybrid).toEqual({ highestSerial: T0, highestKeyId: second.hybrid?.keyId });
    // And the classical key at S is still not "going back" from the hybrid one.
    const third = await judge(
      [await classical('enc-1', T0), await hybrid(xwingKey(0), T0)],
      second.trust,
    );
    expect(third.kind === 'trusted' && third.statement.keyId).toBe(first.statement.keyId);
    expect(third.kind === 'trusted' && third.hybrid?.keyId).toBe(second.hybrid?.keyId);
  });

  it('refuses a different hybrid key at the recorded hybrid serial, and a lower one', async () => {
    const recorded = await judge([
      await classical('enc-2', T0 + 10),
      await hybrid(xwingKey(0), T0 + 10),
    ]);
    if (recorded.kind !== 'trusted') throw new Error('not trusted');
    const swapped = await judge(
      [await classical('enc-2', T0 + 10), await hybrid(xwingKey(1), T0 + 10)],
      recorded.trust,
    );
    expect(swapped.kind === 'trusted' && swapped.hybrid).toBeUndefined();
    expect(swapped.kind === 'trusted' && swapped.hybridSeen).toBe(true);
    const lower = await judge(
      [await classical('enc-2', T0 + 10), await hybrid(xwingKey(2), T0 + 5)],
      recorded.trust,
    );
    expect(lower.kind === 'trusted' && lower.hybrid).toBeUndefined();
    // The hybrid record is kept, not dropped, when no hybrid statement is trusted.
    expect(lower.kind === 'trusted' && lower.trust.hybrid).toEqual(recorded.trust.hybrid);
  });

  it('says a hybrid key was seen even when no classical statement is trusted', async () => {
    const stale = { ...(await classical('enc-3', T0)), notAfter: T0 + 10 };
    const verdict = await judge([stale, { ...(await hybrid(xwingKey(0), T0)), notAfter: T0 + 10 }]);
    expect(verdict.kind).toBe('expired');
    expect(verdict.kind === 'expired' && verdict.hybridSeen).toBe(true);
  });
});

describe('the card’s hybrid-required flag — #3913, ADR 0109 D-5 source 1', () => {
  it('is read back from a flagged card, and absent from an unflagged one', async () => {
    const fingerprint = await instanceIdentityFingerprint(
      stubSha256,
      ORIGIN,
      toHex(stubPublicKey(IDENTITY)),
    );
    const flagged = instanceCard(ORIGIN, fingerprint, { hybridRequired: true });
    expect(flagged.endsWith(INSTANCE_CARD_HYBRID_SUFFIX)).toBe(true);
    const read = parseInstanceCard(flagged, ORIGIN);
    expect(read.ok && read.card.hybridRequired).toBe(true);
    expect(read.ok && read.card.fingerprint).toEqual(fingerprint);
    const plain = parseInstanceCard(instanceCard(ORIGIN, fingerprint), ORIGIN);
    expect(plain.ok && plain.card.hybridRequired).toBe(false);
    // An old app reads exactly 52 characters after `#`: a flagged card is not that.
    expect(flagged.slice(flagged.indexOf('#') + 1)).not.toHaveLength(52);
    // Anything else after the fingerprint is still refused.
    expect(parseInstanceCard(`${flagged}x`, ORIGIN).ok).toBe(false);
    expect(parseInstanceCard(flagged.replace('-hybrid', '-hybri'), ORIGIN).ok).toBe(false);
  });
});
