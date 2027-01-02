// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The record of each sign-in (#5122, ADR 0130 D-3, D-4, D-5), through the real
 * listener and a real SQLite file, read back on a second store or in the file.
 * That a running instance keeps no internet address is
 * `sign-in-records-instance.test.ts`'s.
 */

import { LINK_PURPOSE, RECOVER_PURPOSE } from '@onyourleft/domain';
import { afterEach, describe, expect, it } from 'vitest';

import { TEST_STATEMENT } from '../moderation/moderation-testing.ts';
import { openDatabase } from '../store/node-sqlite.ts';
import { CAPPED_ROWS_A_DAY, SIGN_IN_KEPT_SECONDS } from '../store/sign-ins.ts';
import { SHARED_ROOM } from '../store/testing/index.ts';
import { RECOVERY_ADDRESS_HOLD_SECONDS, SESSION_LIFETIME_SECONDS } from './identity.ts';
import {
  startIdentityInstance,
  testDevice,
  type IdentityInstance,
  type TestDevice,
} from './identity-testing.ts';
import { signInDevice, signInOrigin } from './sign-in-origin.ts';

const ANDROID = 'https://localhost';
const HOUR = 60 * 60;
const DAY = 24 * HOUR;
/** In the documentation range: a country only because the test's look-up says so. */
const LOOKED_UP: Record<string, string> = { '203.0.113.7': 'NL', '198.51.100.4': 'PT' };

let world: IdentityInstance | undefined;
afterEach(async () => {
  await world?.close();
  world = undefined;
});

async function start(
  options: Parameters<typeof startIdentityInstance>[0] = {},
): Promise<IdentityInstance> {
  world = await startIdentityInstance({
    registration: 'open',
    signInRecords: { countryOf: (address) => LOOKED_UP[address] },
    unsynced: true,
    ...options,
    config: {
      clientAddressHeader: 'x-test-client-address',
      trustedProxies: ['127.0.0.1', '::1', '::ffff:127.0.0.1'],
      ...options.config,
    },
  });
  return world;
}

interface Row {
  readonly athlete_id: string;
  readonly at: number;
  readonly kind: string;
  readonly why: string | null;
  readonly device_key: string;
  readonly device_kind: string;
  readonly country: string;
}

/** Every row of `query`, from the file itself. */
function rows<T = Row>(w: IdentityInstance, query = 'select * from sign_in order by id'): T[] {
  const database = openDatabase(w.path);
  try {
    return database.prepare(query).all() as T[];
  } finally {
    database.close();
  }
}

const kinds = (w: IdentityInstance): string[] => rows(w).map(({ kind }) => kind);
const counts = (w: IdentityInstance) =>
  rows<{ reason: string; count: number }>(
    w,
    'select reason, sum(count) as count from sign_in_count group by reason order by reason',
  ).map(({ reason, count }) => [reason, count]);

/** Sign in as the app on a phone does: a statement, its `Origin`, from an address. */
async function signIn(
  w: IdentityInstance,
  device: TestDevice,
  extra: Record<string, unknown> = {},
  from: { origin?: string; address?: string; path?: string } = {},
) {
  // A minute on, so that the challenge limits are nobody's subject here.
  w.clock.ms += 61_000;
  const statement = await device.statement(await w.nonceFor(device));
  const answer = await w.call('POST', from.path ?? '/v1/auth/session', {
    body: { ...statement, ...extra },
    headers: {
      origin: from.origin ?? ANDROID,
      'x-test-client-address': from.address ?? '203.0.113.7',
    },
  });
  return { status: answer.status, body: answer.body as Record<string, unknown> };
}

async function rider(w: IdentityInstance) {
  const device = await testDevice();
  const { status, body } = await signIn(w, device);
  expect(status, JSON.stringify(body)).toBe(200);
  return {
    device,
    athleteId: body.athleteId as string,
    token: body.sessionToken as string,
    recoveryCodes: body.recoveryCodes as string[],
  };
}

async function link(w: IdentityInstance, token: string): Promise<TestDevice> {
  const device = await testDevice();
  const minted = await w.call('POST', '/v1/auth/link-codes', { token });
  const linked = await w.call('POST', '/v1/auth/link', {
    body: {
      ...(await device.statement(await w.nonceFor(device), { purpose: LINK_PURPOSE })),
      linkCode: (minted.body as { linkCode: string }).linkCode,
    },
  });
  expect(linked.status, JSON.stringify(linked.body)).toBe(200);
  return device;
}

async function recover(w: IdentityInstance, proof: Record<string, string>): Promise<TestDevice> {
  const device = await testDevice();
  const recovered = await w.call('POST', '/v1/auth/recover', {
    body: {
      ...(await device.statement(await w.nonceFor(device), { purpose: RECOVER_PURPOSE })),
      ...proof,
    },
  });
  expect(recovered.status, JSON.stringify(recovered.body)).toBe(200);
  return device;
}

describe('one record for each sign-in (#5122, ADR 0130 D-3)', () => {
  it('says when, how, by which key, from which kind of device and which country, and nothing else', async () => {
    const w = await start();
    const { device, athleteId } = await rider(w);
    const at = Math.floor(w.clock.ms / 1000);
    expect(rows(w)).toEqual([
      {
        id: 1,
        athlete_id: athleteId,
        at,
        kind: 'new_account',
        why: null,
        device_key: device.publicKey,
        device_kind: 'android_app',
        country: 'NL',
      },
    ]);
  });

  it('tells a device used before from one the app renewed by itself', async () => {
    const w = await start();
    const { device } = await rider(w);
    await signIn(w, device, {}, { address: '198.51.100.4', origin: 'capacitor://localhost' });
    await signIn(w, device, { renew: true });
    expect(rows(w).map((row) => [row.kind, row.device_kind, row.country])).toEqual([
      ['new_account', 'android_app', 'NL'],
      ['known_device', 'ios_app', 'PT'],
      ['renewed', 'android_app', 'NL'],
    ]);
  });

  it('a device linked with a code is new once, whatever its app says, and known from then on', async () => {
    const w = await start();
    const first = await rider(w);
    const second = await link(w, first.token);
    await signIn(w, second, { renew: true });
    await signIn(w, second, { renew: true });
    expect(rows(w).map((row) => [row.kind, row.device_key])).toEqual([
      ['new_account', first.device.publicKey],
      ['new_device', second.publicKey],
      ['renewed', second.publicKey],
    ]);
  });

  it('a new device with a recovery code and one with a mailed code are two kinds', async () => {
    const w = await start({ emailRecovery: true });
    const first = await rider(w);
    await w.call('POST', '/v1/auth/recovery-email', {
      token: first.token,
      body: { address: 'anna@example.org' },
    });
    await w.call('POST', '/v1/auth/recovery-email/confirm', {
      token: first.token,
      body: { token: w.confirmations.at(-1)?.token },
    });
    w.clock.ms += (RECOVERY_ADDRESS_HOLD_SECONDS + 60) * 1000;
    await signIn(w, await recover(w, { recoveryCode: first.recoveryCodes[0] as string }));
    await w.call('POST', '/v1/auth/recover/email', { body: { address: 'anna@example.org' } });
    await signIn(w, await recover(w, { emailToken: w.mail.at(-1)?.token as string }));
    expect(kinds(w)).toEqual(['new_account', 'recovery_code', 'mailed_code']);
  });

  it('a refusal says why: a revoked key, a suspended account and a refused registration', async () => {
    const owner = await testDevice();
    const w = await start({ moderators: { owner: owner.publicKey } });
    const ownerToken = (await signIn(w, owner)).body.sessionToken as string;
    const first = await rider(w);
    const second = await link(w, first.token);
    await signIn(w, second);
    const revoked = await w.call('POST', `/v1/auth/devices/${second.publicKey}/revoke`, {
      token: first.token,
      body: {},
    });
    expect(revoked.status, JSON.stringify(revoked.body)).toBe(204);
    expect((await signIn(w, second)).status).toBe(401);
    const suspended = await w.call('POST', `/v1/moderation/athletes/${first.athleteId}/suspend`, {
      token: ownerToken,
      body: { reason: 'Repeated abuse.', statement: TEST_STATEMENT },
    });
    expect(suspended.status, JSON.stringify(suspended.body)).toBe(200);
    expect((await signIn(w, first.device)).status).toBe(403);
    // The way out of a suspended account is a sign-in of its own kind.
    const out = await signIn(w, first.device, {}, { path: '/v1/auth/leave-session' });
    expect(out.status, JSON.stringify(out.body)).toBe(200);
    // And a revoked key is refused there too, within the hour: counted, not written again.
    expect((await signIn(w, second, {}, { path: '/v1/auth/leave-session' })).status).toBe(401);
    expect(
      rows(w)
        .slice(3)
        .map((row) => [row.kind, row.why, row.device_key]),
    ).toEqual([
      ['refused', 'key_revoked', second.publicKey],
      ['refused', 'suspended', first.device.publicKey],
      ['way_out', null, first.device.publicKey],
    ]);
    expect(counts(w)).toEqual([['past_limit', 1]]);
  });

  it('a registration an operator refused is its own reason', async () => {
    const owner = await testDevice();
    const w = await start({ registration: 'approval', moderators: { owner: owner.publicKey } });
    const ownerToken = (await signIn(w, owner)).body.sessionToken as string;
    const first = await rider(w);
    const answer = await w.call('POST', `/v1/moderation/registrations/${first.athleteId}/refuse`, {
      token: ownerToken,
      body: { reason: 'Nobody we know.' },
    });
    expect(answer.status, JSON.stringify(answer.body)).toBe(200);
    expect((await signIn(w, first.device)).status).toBe(403);
    expect(rows(w).at(-1)).toMatchObject({ kind: 'refused', why: 'registration_refused' });
  });

  it('opens no session whose record cannot be written', async () => {
    const w = await start();
    const { device, athleteId } = await rider(w);
    const file = openDatabase(w.path);
    try {
      file.exec(
        `create trigger full before insert on sign_in begin select raise(abort, 'full'); end`,
      );
    } finally {
      file.close();
    }
    expect((await signIn(w, device)).status).toBe(500);
    expect(await w.freshRead((store) => store.listSessions(athleteId))).toHaveLength(1);
  });

  it('with no setting, keeps nothing, counts nothing and looks nothing up', async () => {
    const w = await start({ signInRecords: undefined });
    const { device } = await rider(w);
    await signIn(w, device);
    await signIn(w, await testDevice(), { renew: true });
    expect(rows(w)).toEqual([]);
    expect(counts(w)).toEqual([]);
  });
});

describe('a device whose first session is the way out is still new (ADR 0130 D-3)', () => {
  it.each(['new_device', 'recovery_code', 'mailed_code'] as const)(
    'says %s at its first full session, once the suspension is lifted',
    async (kind) => {
      const owner = await testDevice();
      const w = await start({ moderators: { owner: owner.publicKey }, emailRecovery: true });
      const first = await rider(w);
      if (kind === 'mailed_code') {
        await w.call('POST', '/v1/auth/recovery-email', {
          token: first.token,
          body: { address: 'anna@example.org' },
        });
        await w.call('POST', '/v1/auth/recovery-email/confirm', {
          token: first.token,
          body: { token: w.confirmations.at(-1)?.token },
        });
        w.clock.ms += (RECOVERY_ADDRESS_HOLD_SECONDS + 60) * 1000;
      }
      const moderate = async (what: 'suspend' | 'unsuspend') => {
        const token = (await signIn(w, owner)).body.sessionToken as string;
        const answer = await w.call('POST', `/v1/moderation/athletes/${first.athleteId}/${what}`, {
          token,
          body: {
            reason: 'Repeated abuse.',
            ...(what === 'suspend' ? { statement: TEST_STATEMENT } : {}),
          },
        });
        expect(answer.status, JSON.stringify(answer.body)).toBe(200);
      };
      let device: TestDevice;
      if (kind === 'new_device') {
        // A suspended account mints no link code: the device was linked before.
        device = await link(w, first.token);
        await moderate('suspend');
      } else {
        await moderate('suspend');
        if (kind === 'mailed_code') {
          await w.call('POST', '/v1/auth/recover/email', { body: { address: 'anna@example.org' } });
        }
        device = await recover(
          w,
          kind === 'mailed_code'
            ? { emailToken: w.mail.at(-1)?.token as string }
            : { recoveryCode: first.recoveryCodes[0] as string },
        );
      }
      for (let each = 0; each < 2; each += 1) {
        const out = await signIn(w, device, {}, { path: '/v1/auth/leave-session' });
        expect(out.status, JSON.stringify(out.body)).toBe(200);
        w.clock.ms += HOUR * 1000;
      }
      await moderate('unsuspend');
      // Said to be a renewal by an app that hides, and then a renewal.
      await signIn(w, device, { renew: true });
      await signIn(w, device, { renew: true });
      const of = (key: string) =>
        rows(w)
          .filter((row) => row.device_key === key)
          .map((row) => row.kind);
      expect(of(device.publicKey)).toEqual(['way_out', 'way_out', kind, 'renewed']);
    },
  );

  it('and a device that had signed in before is known after it', async () => {
    const owner = await testDevice();
    const w = await start({ moderators: { owner: owner.publicKey } });
    const first = await rider(w);
    const second = await link(w, first.token);
    await signIn(w, second);
    const moderate = async (what: 'suspend' | 'unsuspend', body: Record<string, unknown>) => {
      const token = (await signIn(w, owner)).body.sessionToken as string;
      const answer = await w.call('POST', `/v1/moderation/athletes/${first.athleteId}/${what}`, {
        token,
        body: { reason: 'Repeated abuse.', ...body },
      });
      expect(answer.status, JSON.stringify(answer.body)).toBe(200);
    };
    await moderate('suspend', { statement: TEST_STATEMENT });
    await signIn(w, second, {}, { path: '/v1/auth/leave-session' });
    await moderate('unsuspend', {});
    await signIn(w, second);
    expect(
      rows(w)
        .filter((row) => row.device_key === second.publicKey)
        .map((row) => row.kind),
    ).toEqual(['new_device', 'way_out', 'known_device']);
  });
});

describe('the mark of a device that has only used the way out (ADR 0133)', () => {
  const MARKS = 'select public_key, only_way_out from device_key where only_way_out = 1';

  /** Everything the file holds, table by table. */
  const all = (w: IdentityInstance) =>
    Object.fromEntries(
      rows<{ name: string }>(
        w,
        "select name from sqlite_schema where type = 'table' and name not like 'sqlite_%' order by name",
      ).map(({ name }) => [name, rows<Record<string, unknown>>(w, `select * from "${name}"`)]),
    );
  const change = (w: IdentityInstance, sql: string): void => {
    const file = openDatabase(w.path);
    try {
      file.exec(sql);
    } finally {
      file.close();
    }
  };
  const session = (of: { athleteId: string }, device: TestDevice, scope: 'full' | 'leave') => ({
    tokenSha256: (scope === 'full' ? 'f' : 'e').repeat(64),
    athleteId: of.athleteId,
    deviceKey: device.publicKey,
    expiresAt: 4_000_000_000,
    revokedAt: null,
    scope,
  });
  const said = (kind: 'way_out' | 'renewed', at: number) => ({
    kind,
    at,
    device: 'browser' as const,
    country: 'unknown',
  });

  it('goes at a full session with the records off, which writes nothing else, and the device is a known one when they are on again', async () => {
    const w = await start();
    const first = await rider(w);
    const device = await link(w, first.token);
    await w.freshRead((store) =>
      store.putSession(session(first, device, 'leave'), said('way_out', 1_000)),
    );
    expect(rows(w, MARKS)).toEqual([{ public_key: device.publicKey, only_way_out: 1 }]);
    const before = all(w);
    // The records are off: the session is opened with no record of it.
    await w.freshRead((store) => store.putSession(session(first, device, 'full')));
    const after = all(w);
    expect(after.device_key).toEqual(
      before.device_key?.map((row) => ({ ...row, only_way_out: 0 })),
    );
    expect(after.session).toHaveLength((before.session?.length ?? 0) + 1);
    const others = (each: typeof before) => ({ ...each, device_key: [], session: [] });
    expect(others(after)).toEqual(others(before));
    await w.freshRead((store) => store.touchDeviceKey(first.athleteId, device.publicKey, 2_000));
    await signIn(w, device, { renew: true });
    expect(rows(w).at(-1)).toMatchObject({ device_key: device.publicKey, kind: 'renewed' });
  });

  it('with the records off is neither set by a way out nor written at a full session of a key without it', async () => {
    const w = await start({ signInRecords: undefined });
    const first = await rider(w);
    const device = await link(w, first.token);
    change(
      w,
      `create trigger kept before update of only_way_out on device_key begin select raise(abort, 'written'); end`,
    );
    const before = all(w);
    await w.freshRead((store) => store.putSession(session(first, device, 'leave')));
    await w.freshRead((store) => store.putSession(session(first, device, 'full')));
    const after = all(w);
    expect(after.session).toHaveLength((before.session?.length ?? 0) + 2);
    expect({ ...after, session: [] }).toEqual({ ...before, session: [] });
  });
});

describe('a refusal of a device the account holds stands without its record (ADR 0130 D-3)', () => {
  it.each([
    ['its record', 'sign_in', 0],
    ['its count', 'sign_in_count', 1],
  ] as const)(
    'answers as before when %s cannot be written, and the log has the name of the error alone',
    async (_what, table, earlier) => {
      const owner = await testDevice();
      const lines: string[] = [];
      const w = await start({
        moderators: { owner: owner.publicKey },
        log: (line: string) => lines.push(line),
      });
      const ownerToken = (await signIn(w, owner)).body.sessionToken as string;
      const first = await rider(w);
      const second = await link(w, first.token);
      await w.call('POST', `/v1/auth/devices/${second.publicKey}/revoke`, {
        token: first.token,
        body: {},
      });
      const suspended = await w.call('POST', `/v1/moderation/athletes/${first.athleteId}/suspend`, {
        token: ownerToken,
        body: { reason: 'Repeated abuse.', statement: TEST_STATEMENT },
      });
      expect(suspended.status, JSON.stringify(suspended.body)).toBe(200);
      const refused = async () => {
        const answers = [await signIn(w, second), await signIn(w, first.device)];
        return answers.map(({ status, body }) => [status, (body.error as { code: string }).code]);
      };
      const expected = [
        [401, 'key_revoked'],
        [403, 'account_suspended'],
      ];
      // One of each within the hour, so that the next is only counted.
      for (let each = 0; each < earlier; each += 1) expect(await refused()).toEqual(expected);
      const file = openDatabase(w.path);
      try {
        file.exec(
          `create trigger full before insert on ${table} begin select raise(abort, 'full 203.0.113.7'); end`,
        );
      } finally {
        file.close();
      }
      const kept = rows(w).length;
      expect(await refused()).toEqual(expected);
      expect(rows(w)).toHaveLength(kept);
      const said = lines.filter((line) => line.includes('not-recorded'));
      expect(said.map((line) => JSON.parse(line) as unknown)).toEqual(
        Array.from({ length: 2 }, () => ({ event: 'refusal-not-recorded', error: 'Error' })),
      );
    },
  );
});

describe('a new account and the record of it are one write (#5122)', () => {
  const refusing = (w: IdentityInstance, sql: string): void => {
    const file = openDatabase(w.path);
    try {
      file.exec(sql);
    } finally {
      file.close();
    }
  };

  it('makes no account whose record cannot be written, and the same device gets its recovery codes the next time', async () => {
    const w = await start();
    refusing(
      w,
      `create trigger full before insert on sign_in begin select raise(abort, 'full'); end`,
    );
    const device = await testDevice();
    expect((await signIn(w, device)).status).toBe(500);
    for (const table of ['athlete', 'device_key', 'recovery_code', 'session', 'sign_in']) {
      expect(rows(w, `select * from ${table}`), table).toEqual([]);
    }
    refusing(w, 'drop trigger full');
    const { status, body } = await signIn(w, device);
    expect(status).toBe(200);
    expect(body.registered).toBe(true);
    expect(body.recoveryCodes).not.toHaveLength(0);
    expect(kinds(w)).toEqual(['new_account']);
    expect(
      (await w.call('GET', '/v1/auth/session', { token: body.sessionToken as string })).status,
    ).toBe(200);
  });

  it('says of the device that it has signed in, so that its next sign-in is a known one', async () => {
    const w = await start({ signInRecords: undefined });
    await rider(w);
    expect(rows<{ last_used_at: number }>(w, 'select last_used_at from device_key')).toEqual([
      { last_used_at: Math.floor(w.clock.ms / 1000) },
    ]);
  });
});

describe('a failure that proves no key belongs to nobody (ADR 0130 D-3)', () => {
  it('is refused as before when it cannot be counted, and the log has the name of the error alone', async () => {
    const lines: string[] = [];
    const w = await start({ registration: 'closed', log: (line: string) => lines.push(line) });
    const file = openDatabase(w.path);
    try {
      file.exec(
        `create trigger full before insert on sign_in_count begin select raise(abort, 'full 203.0.113.7'); end`,
      );
    } finally {
      file.close();
    }
    const stranger = await testDevice();
    const wrong = await signIn(w, stranger, { signature: '00'.repeat(64) });
    expect(wrong.status).toBe(401);
    expect(wrong.body).toMatchObject({ error: { code: 'bad_signature' } });
    expect((await signIn(w, stranger)).status, 'closed').toBe(403);
    expect((await signIn(w, stranger, { renew: true })).status, 'unknown').toBe(401);
    expect(counts(w)).toEqual([]);
    const said = lines.filter((line) => line.includes('sign-in-not-counted'));
    expect(said.map((line) => JSON.parse(line) as unknown)).toEqual(
      Array.from({ length: 3 }, () => ({ event: 'sign-in-not-counted', error: 'Error' })),
    );
  });

  it('is one number an hour for each fixed reason, with no key, name, country or address', async () => {
    const w = await start({ registration: 'closed' });
    const stranger = await testDevice();
    expect((await signIn(w, stranger)).status).toBe(403);
    expect((await signIn(w, stranger, { renew: true })).status).toBe(401);
    for (let each = 0; each < 2; each += 1) {
      expect((await signIn(w, stranger, { signature: '00'.repeat(64) })).status).toBe(401);
    }
    const spent = await stranger.statement(await w.nonceFor(stranger));
    await w.call('POST', '/v1/auth/session', { body: spent });
    await w.call('POST', '/v1/auth/session', { body: spent });
    expect(counts(w)).toEqual([
      ['bad_signature', 2],
      ['challenge', 1],
      ['registration_closed', 2],
      ['unknown_key', 1],
    ]);
    expect(rows(w)).toEqual([]);
    expect(rows(w, "select name from pragma_table_info('sign_in_count')")).toEqual([
      { name: 'hour' },
      { name: 'reason' },
      { name: 'count' },
    ]);
  });
});

describe('a flood is bounded and hides nothing (ADR 0130 D-3)', () => {
  it('after 50 rows of a day for an account only the count grows, and a new device is still written', async () => {
    const w = await start();
    const first = await rider(w);
    const other = await rider(w);
    const second = await link(w, first.token);
    const third = await recover(w, { recoveryCode: first.recoveryCodes[0] as string });
    const at = Math.floor(w.clock.ms / 1000);
    const fill = openDatabase(w.path);
    try {
      for (let each = 0; each < CAPPED_ROWS_A_DAY - 1; each += 1) {
        fill
          .prepare(
            `insert into sign_in (athlete_id, at, kind, why, device_key, device_kind, country) values (?, ?, ?, ?, ?, 'unknown', 'unknown')`,
          )
          .run(
            first.athleteId,
            at - each,
            each % 2 === 0 ? 'renewed' : 'refused',
            each % 2 === 0 ? null : 'registration_refused',
            first.device.publicKey,
          );
      }
    } finally {
      fill.close();
    }
    const of = (athleteId: string) => rows(w).filter((row) => row.athlete_id === athleteId).length;
    const before = of(first.athleteId);
    await signIn(w, first.device);
    expect(of(first.athleteId), 'the fiftieth').toBe(before + 1);
    await signIn(w, first.device, { renew: true });
    await signIn(w, first.device);
    expect(of(first.athleteId), 'past it').toBe(before + 1);
    expect(counts(w)).toEqual([['past_limit', 2]]);
    // Said to be a renewal by an app that hides: it is a new device all the same.
    await signIn(w, second, { renew: true });
    await signIn(w, third);
    expect(kinds(w).slice(-2)).toEqual(['new_device', 'recovery_code']);
    await signIn(w, other.device);
    expect(rows(w).at(-1), 'another account’s day is its own').toMatchObject({
      athlete_id: other.athleteId,
      kind: 'known_device',
    });
    w.clock.ms += DAY * 1000;
    await signIn(w, first.device);
    expect(rows(w).at(-1), 'and the next day is a new one').toMatchObject({
      athlete_id: first.athleteId,
      kind: 'known_device',
    });
  });

  it('writes the first way out of a device in an hour, and counts the rest', async () => {
    const owner = await testDevice();
    const w = await start({ moderators: { owner: owner.publicKey } });
    const ownerToken = (await signIn(w, owner)).body.sessionToken as string;
    const first = await rider(w);
    const second = await link(w, first.token);
    const suspended = await w.call('POST', `/v1/moderation/athletes/${first.athleteId}/suspend`, {
      token: ownerToken,
      body: { reason: 'Repeated abuse.', statement: TEST_STATEMENT },
    });
    expect(suspended.status, JSON.stringify(suspended.body)).toBe(200);
    const out = async (device: TestDevice) =>
      expect((await signIn(w, device, {}, { path: '/v1/auth/leave-session' })).status).toBe(200);
    for (let each = 0; each < 3; each += 1) await out(first.device);
    await out(second);
    const wayOuts = () =>
      rows(w)
        .filter((row) => row.kind === 'way_out')
        .map((row) => row.device_key);
    expect(wayOuts()).toEqual([first.device.publicKey, second.publicKey]);
    expect(counts(w)).toEqual([['past_limit', 2]]);
    w.clock.ms += HOUR * 1000;
    await out(first.device);
    expect(wayOuts()).toHaveLength(3);
  });

  it('writes one refusal an hour for each account and reason', async () => {
    const w = await start();
    const first = await rider(w);
    const second = await link(w, first.token);
    await w.call('POST', `/v1/auth/devices/${second.publicKey}/revoke`, {
      token: first.token,
      body: {},
    });
    for (let each = 0; each < 3; each += 1) await signIn(w, second);
    expect(kinds(w)).toEqual(['new_account', 'refused']);
    expect(counts(w)).toEqual([['past_limit', 2]]);
    w.clock.ms += HOUR * 1000;
    await signIn(w, second);
    expect(kinds(w)).toEqual(['new_account', 'refused', 'refused']);
  });
});

describe('what is cleared, and when (ADR 0130 D-5)', () => {
  const sweep = (w: IdentityInstance) => w.identity.sweepSignIns(900);

  it('a record and a count go at 90 days and not a second sooner, and leave nothing in the file', async () => {
    const w = await start();
    const first = await rider(w);
    await signIn(w, await testDevice(), { renew: true });
    const at = rows(w)[0]?.at ?? 0;
    w.clock.ms = (at + SIGN_IN_KEPT_SECONDS - 1) * 1000;
    await signIn(w, first.device);
    w.clock.ms = (at + SIGN_IN_KEPT_SECONDS - 1) * 1000;
    await sweep(w);
    expect(kinds(w)).toEqual(['new_account', 'known_device']);
    w.clock.ms += 1000;
    await sweep(w);
    expect(kinds(w)).toEqual(['known_device']);
    expect(counts(w)).toEqual([]);
    // A row in the file is its columns end to end: how, then the key.
    const row = `known_device${first.device.publicKey}`;
    expect(await w.databaseBytes(), 'the control: it was there').toContain(row);
    w.clock.ms += SIGN_IN_KEPT_SECONDS * 1000 + 61_000;
    await sweep(w);
    expect(rows(w)).toEqual([]);
    expect(await w.databaseBytes()).not.toContain(row);
  });

  it('a session goes once it is signed out or has run out, and not while it is good or a room still asks after it', async () => {
    const w = await start();
    const out = await rider(w);
    const riding = await rider(w);
    const lapsed = await rider(w);
    const held = async (who: { athleteId: string }) =>
      (await w.freshRead((store) => store.listSessions(who.athleteId))).map(
        ({ tokenSha256 }) => tokenSha256,
      );
    const inRoom = await held(riding);
    // A rider in a room, on the session they entered with.
    await w.freshRead((store) => store.putRoom(SHARED_ROOM));
    const entered = await w.call('POST', `/v1/rooms/${SHARED_ROOM.id}/ticket`, {
      token: riding.token,
      body: { declaredMassKilograms: 72 },
    });
    expect(entered.status, JSON.stringify(entered.body)).toBe(200);
    const { roomSessions } = w.identity;
    const { ticket } = entered.body as { ticket: string };
    expect(await roomSessions.admit(SHARED_ROOM.id, ticket, 'socket')).toBeDefined();
    await w.call('DELETE', '/v1/auth/session', { token: out.token });
    await sweep(w);
    expect(await held(out)).toEqual([]);
    expect(await held(lapsed)).toHaveLength(1);
    expect((await w.call('GET', '/v1/auth/session', { token: lapsed.token })).status).toBe(200);
    w.clock.ms += SESSION_LIFETIME_SECONDS * 1000;
    const again = (await signIn(w, lapsed.device)).body.sessionToken as string;
    await sweep(w);
    expect(await held(riding)).toEqual(inRoom);
    expect(await held(lapsed)).toHaveLength(1);
    expect((await w.call('GET', '/v1/auth/session', { token: again })).status).toBe(200);
    roomSessions.left('socket');
    await sweep(w);
    expect(await held(riding)).toEqual([]);
  });

  it('an admin session goes once it has run out or stood unused, and not before', async () => {
    const w = await start();
    const { athleteId, device } = await rider(w);
    const at = Math.floor(w.clock.ms / 1000);
    const file = openDatabase(w.path);
    try {
      for (const [letter, seen, expires] of [
        ['a', at - 899, at + 1],
        ['b', at - 900, at + 1],
        ['c', at, at],
      ] as const) {
        file
          .prepare(
            `insert into admin_session (token_sha256, athlete_id, owner_key, strength, listener, csrf_sha256, created_at, last_seen_at, expires_at) values (?, ?, ?, 'code', 'loopback', ?, 1, ?, ?)`,
          )
          .run(letter.repeat(64), athleteId, device.publicKey, letter.repeat(64), seen, expires);
      }
    } finally {
      file.close();
    }
    await sweep(w);
    expect(rows(w, 'select token_sha256 as id from admin_session')).toEqual([
      { id: 'a'.repeat(64) },
    ]);
  });
});

describe('a rider’s own copy, and what erasing leaves (ADR 0130 D-4)', () => {
  it('exports every sign-in, with the country of the device that asks and of no other', async () => {
    const w = await start();
    const first = await rider(w);
    const stranger = await rider(w);
    const alone = await w.call('GET', '/v1/account/export', { token: stranger.token });
    const second = await link(w, first.token);
    await signIn(w, second, {}, { address: '198.51.100.4' });
    const answer = await w.call('GET', '/v1/account/export', { token: first.token });
    expect(answer.status).toBe(200);
    const { signIns, notIncluded } = answer.body as {
      signIns: Record<string, unknown>[];
      notIncluded: string[];
    };
    const at = rows(w).filter((row) => row.athlete_id === first.athleteId);
    expect(signIns).toEqual([
      {
        at: at[0]?.at,
        kind: 'new_account',
        why: null,
        deviceKind: 'android_app',
        deviceKey: first.device.publicKey,
        country: 'NL',
      },
      {
        at: at[1]?.at,
        kind: 'new_device',
        why: null,
        deviceKind: 'android_app',
        deviceKey: second.publicKey,
        country: null,
      },
    ]);
    const says = (each: string): boolean => each.startsWith('The country your other devices');
    expect(notIncluded.filter(says)).toHaveLength(1);
    expect((alone.body as { notIncluded: string[] }).notIncluded.filter(says)).toEqual([]);
    expect(JSON.stringify(answer.body)).not.toContain('"PT"');
  });

  it('a suspended rider’s export follows the same rule', async () => {
    const owner = await testDevice();
    const w = await start({ moderators: { owner: owner.publicKey } });
    const ownerToken = (await signIn(w, owner)).body.sessionToken as string;
    const first = await rider(w);
    const second = await link(w, first.token);
    await signIn(w, second, {}, { address: '198.51.100.4' });
    await w.call('POST', `/v1/moderation/athletes/${first.athleteId}/suspend`, {
      token: ownerToken,
      body: { reason: 'Repeated abuse.', statement: TEST_STATEMENT },
    });
    const out = await signIn(w, first.device, {}, { path: '/v1/auth/leave-session' });
    const answer = await w.call('GET', '/v1/account/export', {
      token: out.body.sessionToken as string,
    });
    expect(
      (answer.body as { signIns: { kind: string; country: string | null }[] }).signIns.map(
        ({ kind, country }) => [kind, country],
      ),
    ).toEqual([
      ['new_account', 'NL'],
      ['new_device', null],
      ['way_out', 'NL'],
    ]);
  });

  it('goes with the account, and no other rider’s goes with it', async () => {
    const w = await start();
    const first = await rider(w);
    const second = await rider(w);
    const erased = await w.call('DELETE', '/v1/account', {
      token: first.token,
      body: { recoveryCode: first.recoveryCodes[0] },
    });
    expect(erased.status, JSON.stringify(erased.body)).toBe(204);
    expect(rows(w).map((row) => row.athlete_id)).toEqual([second.athleteId]);
  });
});

describe('what a request says of itself (ADR 0130 D-4)', () => {
  it('names the kind of device by its Origin, as the claim it is', () => {
    expect(
      [
        'https://localhost',
        'capacitor://localhost',
        'https://app.example',
        'http://localhost:5173',
        'null',
        '',
        'file://',
        null,
      ].map(signInDevice),
    ).toEqual([
      'android_app',
      'ios_app',
      'browser',
      'browser',
      'unknown',
      'unknown',
      'unknown',
      'unknown',
    ]);
  });

  it('keeps two capital letters, and for anything else, no address, no look-up or a failed one, unknown', () => {
    const from = (
      countryOf?: (address: string) => string | undefined,
      address: string | null = 'x',
    ) => signInOrigin('browser', address, countryOf).country;
    expect(from(() => 'GB')).toBe('GB');
    for (const wrong of ['gb', 'GBR', 'G', '', 'G1', '203.0.113.7', 'GB\n', undefined]) {
      expect(
        from(() => wrong),
        String(wrong),
      ).toBe('unknown');
    }
    expect(from()).toBe('unknown');
    expect(from(() => 'GB', null)).toBe('unknown');
    expect(
      from((address) => {
        throw new Error(`no country for ${address}`);
      }),
    ).toBe('unknown');
  });
});
