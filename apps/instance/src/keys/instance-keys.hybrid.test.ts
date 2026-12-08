// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The instance's third key, X-Wing (#3913, ADR 0109 D-2, D-4, D-7): made only
 * when asked in phase 1, always in a rotation that raises the serial, rotated
 * with the X25519 key ever after, wrapped as a `raw-seed` under its own role,
 * served in an `oyl-instance-key-v2` statement, flagged on the card, and the
 * start check that refuses to start without the algorithm.
 */

import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  fromHex,
  instanceHybridKeyStatementBytes,
  parseInstanceCard,
  setupXWingRecipient,
  setupXWingSender,
  utf8Encode,
  type InstanceHybridKeyStatement,
} from '@onyourleft/domain';

import { instanceHpkePrimitives, instanceXWing, verifyEd25519 } from '../auth/crypto.ts';
import { openSqlStore } from '../store/open-sql-store.ts';
import type { SqlStore } from '../store/sql-store.ts';
import {
  createInstanceKeys,
  ENCRYPTION_KEY_LIFE_SECONDS,
  hybridStartRefusal,
  InstanceKeysUnavailable,
  NO_HYBRID_ALGORITHM_SENTENCE,
  type InstanceKeys,
} from './instance-keys.ts';
import { secretBytes } from './instance-keys-testing.ts';
import { unwrapPrivateKey, wrappingKeys } from './wrap.ts';

const ORIGIN = 'https://ride.example';
const SECRET = secretBytes(7);
const DAY = 86_400;
const T0 = 1_790_000_000;

let directory: string;
let store: SqlStore | undefined;
const clock = { s: T0 };

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'oyl-hybrid-keys-'));
  clock.s = T0;
});
afterEach(async () => {
  await store?.close();
  store = undefined;
  await rm(directory, { recursive: true, force: true });
});

async function keys(
  options: { xwing?: boolean; ensureHybrid?: boolean } = {},
): Promise<InstanceKeys> {
  await store?.close();
  store = await openSqlStore(join(directory, 'instance.sqlite'));
  return createInstanceKeys({
    store,
    secret: SECRET,
    origin: ORIGIN,
    now: () => clock.s,
    xwing: options.xwing ?? true,
    ...(options.ensureHybrid === undefined ? {} : { ensureHybrid: options.ensureHybrid }),
  });
}

async function rows() {
  if (store === undefined) throw new Error('no store');
  return store.listInstanceKeys();
}

describe('a first hybrid key, in phase 1 — #3913, ADR 0109 D-4, D-7', () => {
  it('is never made by the rule’s own pass, however long the instance runs', async () => {
    const k = await keys();
    await k.maintain();
    clock.s += ENCRYPTION_KEY_LIFE_SECONDS + DAY;
    await k.maintain();
    expect((await rows()).filter((row) => row.role === 'hybrid')).toEqual([]);
    expect(await k.holdsHybridKey()).toBe(false);
  });

  it('is made by the operator’s rotation, as a ROTATION: a new classical key beside it, at a higher serial', async () => {
    const k = await keys();
    await k.maintain();
    const before = (await rows()).find((row) => row.role === 'encryption');
    clock.s += 60;
    const rotated = await k.rotate({ hybrid: true });
    const after = await rows();
    const hybrid = after.find((row) => row.role === 'hybrid');
    const classical = after.find((row) => row.keyId === rotated.keyId);
    expect(hybrid?.keyId).toBe(rotated.hybridKeyId);
    expect(hybrid?.publicKey).toHaveLength(1216);
    expect(classical?.serial).toBeGreaterThan(before?.serial ?? Number.POSITIVE_INFINITY);
    expect(hybrid?.serial).toBe(classical?.serial);
    expect(hybrid?.createdAt).toBe(classical?.createdAt);
    expect(await k.holdsHybridKey()).toBe(true);
  });

  it('is made at start by the early-refuse setting, as a rotation that raises the serial', async () => {
    const plain = await keys();
    await plain.maintain();
    const before = (await rows()).find((row) => row.role === 'encryption');
    clock.s += 60;
    const refusing = await keys({ ensureHybrid: true });
    const done = await refusing.maintain();
    expect(done.rotated).toBe(true);
    const after = await rows();
    const hybrid = after.find((row) => row.role === 'hybrid');
    expect(hybrid?.serial).toBeGreaterThan(before?.serial ?? Number.POSITIVE_INFINITY);
    expect(after.filter((row) => row.role === 'encryption' && row.supersededAt === null)).toEqual([
      expect.objectContaining({ serial: hybrid?.serial }),
    ]);
  });

  it('writes nothing without X-Wing: the rotation is refused before any key is made', async () => {
    const k = await keys({ xwing: false });
    await k.maintain();
    const held = await rows();
    await expect(k.rotate({ hybrid: true })).rejects.toMatchObject({
      code: 'no-hybrid-algorithm',
      message: NO_HYBRID_ALGORITHM_SENTENCE,
    });
    expect(await rows()).toEqual(held);
  });
});

describe('a rotation is one write — #3935, ADR 0109 D-4', () => {
  it('leaves both keys as they were when the hybrid key cannot be written: never the classical key alone', async () => {
    store = await openSqlStore(join(directory, 'instance.sqlite'));
    const real = store;
    let classicalId: string | undefined;
    let armed = false;
    // The hybrid row is refused INSIDE the store's write, as a crash between
    // the two rows would stop it: it collides with the classical row's id.
    const spoilt: SqlStore = {
      ...real,
      addEncryptionKey: (...written: Parameters<SqlStore['addEncryptionKey']>) => {
        const [key, hybrid] = written.map((row) => {
          if (row?.role === 'encryption') classicalId = row.keyId;
          return armed && row?.role === 'hybrid'
            ? { ...row, keyId: classicalId ?? row.keyId }
            : row;
        });
        return real.addEncryptionKey(key!, hybrid);
      },
    };
    const k = createInstanceKeys({
      store: spoilt,
      secret: SECRET,
      origin: ORIGIN,
      now: () => clock.s,
      xwing: true,
    });
    await k.maintain();
    await k.rotate({ hybrid: true });
    const held = await rows();
    clock.s += 60;
    armed = true;
    await expect(k.rotate()).rejects.toThrow(/UNIQUE/);
    expect(await rows()).toEqual(held);
  });
});

describe('a reset cut short — #3950', () => {
  // `reset` is several writes (#3950 F5): the keys cleared, the identity key
  // written, then the classical and hybrid keys. Operating, "Instance keys",
  // documents the recovery when a crash stops it part-way; this holds it.
  async function cutShort(failing: 'putInstanceKey' | 'addEncryptionKey'): Promise<SqlStore> {
    store = await openSqlStore(join(directory, 'instance.sqlite'));
    const real = store;
    const k = createInstanceKeys({
      store: real,
      secret: SECRET,
      origin: ORIGIN,
      now: () => clock.s,
      xwing: true,
    });
    await k.maintain();
    await k.rotate({ hybrid: true });
    clock.s += 60;
    const crashing = createInstanceKeys({
      store: {
        ...real,
        [failing]: () => Promise.reject(new Error('the process died here')),
      },
      secret: SECRET,
      origin: ORIGIN,
      now: () => clock.s,
      xwing: true,
    });
    await expect(crashing.reset()).rejects.toThrow('the process died here');
    expect((await rows()).some((row) => row.role === 'hybrid')).toBe(false);
    return real;
  }

  it.each(['putInstanceKey', 'addEncryptionKey'] as const)(
    'stopped at %s, leaves no hybrid key, and init then rotate --hybrid gives one back, card and all',
    async (failing) => {
      await cutShort(failing);
      clock.s += 60;
      const operator = await keys();
      await operator.maintain();
      expect(await operator.holdsHybridKey()).toBe(false);
      const rotated = await operator.rotate({ hybrid: true });
      expect(rotated.hybridKeyId).toBeDefined();
      const shown = await operator.show();
      expect(shown.hybridKeys).toEqual([expect.objectContaining({ keyId: rotated.hybridKeyId })]);
      expect(shown.card).toMatch(/-hybrid$/);
    },
  );
});

describe('once a hybrid key is held — #3913, ADR 0109 D-4, D-7', () => {
  it('every rotation of the rule makes a new one with the classical key, at the same serial', async () => {
    const k = await keys();
    await k.maintain();
    await k.rotate({ hybrid: true });
    clock.s += ENCRYPTION_KEY_LIFE_SECONDS + 1;
    const done = await k.maintain();
    expect(done.rotated).toBe(true);
    const current = (await rows()).filter(
      (row) => row.supersededAt === null && row.role !== 'identity',
    );
    expect(current.map((row) => row.role).sort()).toEqual(['encryption', 'hybrid']);
    expect(new Set(current.map((row) => row.serial)).size).toBe(1);
    // The superseded hybrid key is kept through the overlap, as the classical one is.
    expect((await rows()).filter((row) => row.role === 'hybrid')).toHaveLength(2);
  });

  it('serves a signed oyl-instance-key-v2 statement beside the classical one, and flags the card', async () => {
    const k = await keys();
    await k.maintain();
    await k.rotate({ hybrid: true });
    const served = await k.served();
    const hybrid = served.statements.find(
      (each) => each.statement.purpose === 'oyl-instance-key-v2',
    );
    expect(hybrid).toBeDefined();
    if (hybrid === undefined) return;
    const statement = hybrid.statement as InstanceHybridKeyStatement;
    expect(statement.kem).toBe('MLKEM768-X25519');
    expect(
      await verifyEd25519(
        served.identityKey,
        instanceHybridKeyStatementBytes(statement),
        hybrid.signature,
      ),
    ).toBe(true);
    const shown = await k.show();
    expect(shown.hybridKeys).toHaveLength(1);
    const card = parseInstanceCard(shown.card, ORIGIN);
    expect(card.ok && card.card.hybridRequired).toBe(true);
  });

  it('re-signs the hybrid statement daily, as the classical one', async () => {
    const k = await keys();
    await k.maintain();
    await k.rotate({ hybrid: true });
    clock.s += DAY + 60;
    expect((await k.maintain()).signed).toBe(true);
    const newest = (await k.served()).statements.find(
      (each) => each.statement.purpose === 'oyl-instance-key-v2',
    );
    expect(newest?.statement.issuedAt).toBe(clock.s);
  });

  it('opens what is sealed to it: the unwrapped private half is a working X-Wing key', async () => {
    const k = await keys();
    await k.maintain();
    await k.rotate({ hybrid: true });
    const served = await k.served();
    const statement = served.statements.find(
      (each) => each.statement.purpose === 'oyl-instance-key-v2',
    )?.statement;
    if (statement === undefined) throw new Error('no hybrid statement');
    // A restart: nothing in memory, the seed unwrapped from the row.
    const restarted = await keys();
    const pair = await restarted.hybridKey(statement.keyId);
    expect(pair?.serial).toBe(statement.serial);
    const info = utf8Encode('oyl-sealed-v2');
    const sender = await setupXWingSender(
      instanceHpkePrimitives,
      instanceXWing,
      fromHex(statement.encryptionKey, 'the hybrid key'),
      info,
    );
    const ct = await sender.seal(new Uint8Array(0), utf8Encode('hello'));
    if (pair === undefined) throw new Error('no key');
    const opened = await setupXWingRecipient(
      instanceHpkePrimitives,
      instanceXWing,
      pair.privateKey,
      sender.enc,
      info,
    );
    expect(await opened.open(new Uint8Array(0), ct)).toEqual(utf8Encode('hello'));
    // `encryptionKey` never hands out the hybrid key, nor `hybridKey` the classical one.
    expect(await restarted.encryptionKey(statement.keyId)).toBeUndefined();
  });

  it('wraps the 32-byte seed under its own role: it does not unwrap as the encryption role', async () => {
    const k = await keys();
    await k.maintain();
    await k.rotate({ hybrid: true });
    const hybrid = (await rows()).find((row) => row.role === 'hybrid');
    if (hybrid === undefined) throw new Error('no hybrid row');
    const wrapping = await wrappingKeys(SECRET);
    const binding = { keyId: hybrid.keyId, instanceOrigin: ORIGIN };
    expect(await unwrapPrivateKey(wrapping, { ...binding, role: 'hybrid' }, hybrid)).toBeDefined();
    expect(
      await unwrapPrivateKey(wrapping, { ...binding, role: 'encryption' }, hybrid),
    ).toBeUndefined();
    // AES-GCM's 16-byte tag over the 32-byte seed: never a PKCS #8 document.
    expect(hybrid.wrapped).toHaveLength(48);
  });

  it('a reset makes a new hybrid key too, and refuses with no X-Wing rather than drop it', async () => {
    const k = await keys();
    await k.maintain();
    await k.rotate({ hybrid: true });
    const shown = await k.reset();
    expect(shown.hybridKeys).toHaveLength(1);
    const without = await keys({ xwing: false });
    await expect(without.reset()).rejects.toBeInstanceOf(InstanceKeysUnavailable);
    expect((await rows()).some((row) => row.role === 'hybrid')).toBe(true);
  });
});

describe('the start check — #3913, ADR 0109 D-2, D-7', () => {
  const ok = { holdsHybridKey: false, xwing: true, refuseClassical: false, keyed: true };

  it('starts an instance with no hybrid key and no algorithm, which seals classically', () => {
    expect(hybridStartRefusal({ ...ok, xwing: false })).toBeUndefined();
    expect(hybridStartRefusal(ok)).toBeUndefined();
    expect(hybridStartRefusal({ ...ok, holdsHybridKey: true })).toBeUndefined();
  });

  it('refuses to start holding a hybrid key without the algorithm, naming the reason', () => {
    expect(hybridStartRefusal({ ...ok, holdsHybridKey: true, xwing: false })).toContain(
      NO_HYBRID_ALGORITHM_SENTENCE,
    );
  });

  it('refuses to start with the early-refuse setting and no way to hold a hybrid key', () => {
    expect(hybridStartRefusal({ ...ok, refuseClassical: true, xwing: false })).toContain(
      'OYL_INSTANCE_REFUSE_CLASSICAL_SEALING',
    );
    expect(hybridStartRefusal({ ...ok, refuseClassical: true, keyed: false })).toContain(
      'OYL_INSTANCE_REFUSE_CLASSICAL_SEALING',
    );
    expect(hybridStartRefusal({ ...ok, refuseClassical: true })).toBeUndefined();
  });
});
