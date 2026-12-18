// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **A username, sign-in by email, mail links and the billing token** (#3509,
 * ADR 0105 D-2.2, D-2.3, D-2.6), every case through the route a client uses
 * and read back through the store or the route a consumer reads.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { runInNewContext } from 'node:vm';

import { ERASE_ACCOUNT_PURPOSE, RECOVER_PURPOSE } from '@onyourleft/domain';

import { ROUTES } from '../routes.ts';
import { UsernameTakenError } from '../store/sql-store.ts';
import {
  ATHLETE_A,
  ATHLETE_B,
  createStoreHarness,
  deviceKeyFixture,
  registrationFixture,
  type StoreHarness,
} from '../store/testing/index.ts';
import type { Schema } from '../route-kit.ts';
import {
  BILLING_TOKEN_LIFETIME_SECONDS,
  DEFAULT_LIMITS,
  mailLinkBase,
  RECOVERY_ADDRESS_HOLD_SECONDS,
} from './identity.ts';
import {
  startIdentityInstance,
  TEST_ORIGIN,
  testDevice,
  type IdentityInstance,
  type TestDevice,
} from './identity-testing.ts';
import { startModerationWorld } from '../moderation/moderation-testing.ts';
import { sealedHandlerCall } from '../sealed/sealed-testing.ts';
import { PAGE_MAIN_ID } from '../html.ts';
import { MAIL_LINK_PAGE_HEADERS, PAGE_SCRIPT, PAGE_SCRIPT_SHA256 } from './mail-link-page.ts';
import {
  billingMailText,
  CONFIRM_LINK_PATH,
  confirmationMailText,
  RECOVER_LINK_PATH,
  recoveryMailText,
} from './recovery-mail.ts';
import { checkUsername, RESERVED_USERNAMES } from './username.ts';
import { CURRENT_HEALTH_DATA_CONSENT_VERSION } from './health-data-consent.ts';

let world: IdentityInstance | undefined;
afterEach(async () => {
  await world?.close();
  world = undefined;
});

type Options = Parameters<typeof startIdentityInstance>[0];

async function start(options: Options = {}): Promise<IdentityInstance> {
  world = await startIdentityInstance({ emailRecovery: true, usernames: 'on', ...options });
  return world;
}

const HOLD_MS = RECOVERY_ADDRESS_HOLD_SECONDS * 1000;

interface Answer {
  readonly status: number;
  readonly body: unknown;
}

interface Key {
  readonly device: TestDevice;
  readonly token: string;
  readonly athleteId: string;
}

const codeIn = (answer: Answer): unknown =>
  (answer.body as { error?: { code?: unknown } } | null)?.error?.code;

const fieldIn = (answer: Answer): unknown =>
  (answer.body as { error?: { fields?: { field?: unknown }[] } } | null)?.error?.fields?.[0]?.field;

async function register(w: IdentityInstance, extra: Record<string, unknown> = {}): Promise<Key> {
  const device = await testDevice();
  const signed = await w.signIn(device, extra);
  expect(signed.status, JSON.stringify(signed.body)).toBe(200);
  return {
    device,
    token: signed.body.sessionToken as string,
    athleteId: signed.body.athleteId as string,
  };
}

function call(w: IdentityInstance, key: Key, method: string, path: string, body?: unknown) {
  return w.call(method, path, { token: key.token, ...(body === undefined ? {} : { body }) });
}

/** `key` gives and confirms `address`, then the hold is waited out: established. */
async function establish(w: IdentityInstance, key: Key, address: string): Promise<void> {
  const given = await call(w, key, 'POST', '/v1/auth/recovery-email', { address });
  expect(given.status, JSON.stringify(given.body)).toBe(204);
  const confirmed = await call(w, key, 'POST', '/v1/auth/recovery-email/confirm', {
    token: w.confirmations.at(-1)!.token,
  });
  expect(confirmed.status, JSON.stringify(confirmed.body)).toBe(204);
  w.clock.ms += HOLD_MS + 60_000;
}

/** `recover` on a NEW device with a mailed token. */
async function recoverWith(w: IdentityInstance, emailToken: string): Promise<Answer> {
  const device = await testDevice();
  const statement = await device.statement(await w.nonceFor(device), {
    purpose: RECOVER_PURPOSE,
    issuedAt: Math.floor(w.clock.ms / 1000),
  });
  return w.call('POST', '/v1/auth/recover', { body: { ...statement, emailToken } });
}

async function account(w: IdentityInstance, key: Key) {
  const read = await call(w, key, 'GET', '/v1/auth/account');
  expect(read.status).toBe(200);
  return read.body as {
    username: string | null;
    healthDataConsentedAt: number | null;
    healthDataConsentVersion: string | null;
  };
}

describe('a username’s rules (#3509, ADR 0105 D-2.2)', () => {
  it('takes 3 to 30 of a-z 0-9 - _, case-folded, and refuses the rest', () => {
    expect(checkUsername('Anna_Rides-2')).toEqual({ ok: true, username: 'anna_rides-2' });
    expect(checkUsername('  bea  ')).toEqual({ ok: true, username: 'bea' });
    expect(checkUsername('ab')).toEqual({ ok: false, problem: 'length' });
    expect(checkUsername('a'.repeat(31))).toEqual({ ok: false, problem: 'length' });
    expect(checkUsername('a'.repeat(30))).toEqual({ ok: true, username: 'a'.repeat(30) });
    expect(checkUsername('anna rides')).toEqual({ ok: false, problem: 'characters' });
    expect(checkUsername('anna.r')).toEqual({ ok: false, problem: 'characters' });
    expect(checkUsername('ánna')).toEqual({ ok: false, problem: 'characters' });
    expect(checkUsername('-anna')).toEqual({ ok: false, problem: 'characters' });
  });

  it('refuses every reserved word, folded and with its separators taken out', () => {
    for (const word of RESERVED_USERNAMES) {
      expect(checkUsername(word.toUpperCase())).toEqual({ ok: false, problem: 'reserved' });
    }
    expect(checkUsername('on-your-left')).toEqual({ ok: false, problem: 'reserved' });
    expect(checkUsername('admin_')).toEqual({ ok: false, problem: 'reserved' });
    expect(checkUsername('ad_min')).toEqual({ ok: false, problem: 'reserved' });
  });
});

describe('a username at sign-up and after (#3509)', () => {
  it('is kept folded at registration, read back by the rider’s own account, and unique case-folded', async () => {
    const w = await start();
    const anna = await register(w, { username: 'Anna_R' });
    expect((await account(w, anna)).username).toBe('anna_r');
    expect(await w.freshRead((store) => store.findAthleteByUsername('anna_r'))).toBe(
      anna.athleteId,
    );

    const again = await w.signIn(await testDevice(), { username: 'ANNA_r' });
    expect(codeIn(again)).toBe('username_taken');
    expect(again.status).toBe(409);
  });

  it('is refused where the instance takes none, and is off unless the operator turns it on', async () => {
    const w = await start({ usernames: undefined });
    const refused = await w.signIn(await testDevice(), { username: 'anna' });
    expect(codeIn(refused)).toBe('validation_failed');
    expect(fieldIn(refused)).toBe('username');
    const rider = await register(w);
    expect(codeIn(await call(w, rider, 'POST', '/v1/auth/username', { username: 'anna' }))).toBe(
      'not_found',
    );
    expect(
      codeIn(await w.call('POST', '/v1/auth/recover/email', { body: { username: 'anna' } })),
    ).toBe('not_found');
  });

  it('rate-limits the taken answer per client address, counting every try before the look', async () => {
    const w = await start({
      limits: {
        ...DEFAULT_LIMITS,
        registrationPerAddress: { limit: 10_000, windowMs: 60_000 },
        sealedPerSession: { limit: 10_000, windowMs: 60_000 },
        sessionlessSealedPerAddress: { limit: 10_000, windowMs: 60_000 },
        usernameChecksPerAddress: { limit: 2, windowMs: 60 * 60_000 },
      },
    });
    await register(w, { username: 'anna' });
    expect(codeIn(await w.signIn(await testDevice(), { username: 'anna' }))).toBe('username_taken');
    // Over the limit, a free name and a taken one answer alike.
    expect(codeIn(await w.signIn(await testDevice(), { username: 'anna' }))).toBe('rate_limited');
    expect(codeIn(await w.signIn(await testDevice(), { username: 'free-name' }))).toBe(
      'rate_limited',
    );
  });

  it('on an invite-only instance tells a taken name to the holder of a spendable invitation and to nobody else', async () => {
    const w = await startModerationWorld({
      emailRecovery: true,
      usernames: 'on',
      registration: 'invite',
    });
    world = w;
    expect((await w.as(w.owner, 'POST', '/v1/auth/username', { username: 'anna' })).status).toBe(
      200,
    );
    // No invitation: a name that is held and one that is free answer alike.
    const bogus = 'aaaa-bbbb-cccc-dddd';
    const taken = await w.signIn(await testDevice(), { username: 'anna', inviteCode: bogus });
    const free = await w.signIn(await testDevice(), { username: 'free-name', inviteCode: bogus });
    expect(codeIn(taken)).toBe('code_unknown');
    expect(codeIn(free)).toBe('code_unknown');
    // A spendable invitation reaches the name, and a refusal spends nothing.
    const { inviteCode } = (
      await w.as(w.owner, 'POST', '/v1/moderation/invites', { reason: 'Tuesday group' })
    ).body as { inviteCode: string };
    const held = await w.signIn(await testDevice(), { username: 'anna', inviteCode });
    expect(codeIn(held)).toBe('username_taken');
    const used = await w.signIn(await testDevice(), { username: 'free-name', inviteCode });
    expect(used.status, JSON.stringify(used.body)).toBe(200);
  });

  it('is chosen or changed later by the rider, and another’s name is refused, rate-limited per athlete', async () => {
    const w = await start({
      limits: {
        ...DEFAULT_LIMITS,
        registrationPerAddress: { limit: 10_000, windowMs: 60_000 },
        sealedPerSession: { limit: 10_000, windowMs: 60_000 },
        sessionlessSealedPerAddress: { limit: 10_000, windowMs: 60_000 },
        usernameChecksPerAddress: { limit: 3, windowMs: 60 * 60_000 },
      },
    });
    await register(w, { username: 'anna' });
    const bea = await register(w);
    const set = await call(w, bea, 'POST', '/v1/auth/username', { username: 'Bea' });
    expect(set).toEqual({ status: 200, body: { username: 'bea' } });
    const changed = await call(w, bea, 'POST', '/v1/auth/username', { username: 'bea-2' });
    expect(changed.status).toBe(200);
    expect((await account(w, bea)).username).toBe('bea-2');
    expect(await w.freshRead((store) => store.findAthleteByUsername('bea'))).toBeUndefined();
    expect(codeIn(await call(w, bea, 'POST', '/v1/auth/username', { username: 'ANNA' }))).toBe(
      'username_taken',
    );
    expect(codeIn(await call(w, bea, 'POST', '/v1/auth/username', { username: 'bea-3' }))).toBe(
      'rate_limited',
    );
    expect((await account(w, bea)).username).toBe('bea-2');
  });

  it('on the hosted sign-up, asks for a username, an address, 18+ and the health-data consent, and writes nothing without one', async () => {
    const w = await start({ usernames: 'required' });
    const full = {
      username: 'cat',
      recoveryEmail: 'cat@example.org',
      confirmsAdult: true,
      consentsToHealthData: true,
      healthDataConsentVersion: CURRENT_HEALTH_DATA_CONSENT_VERSION,
    };
    for (const [field, without] of [
      ['username', { ...full, username: undefined }],
      ['recoveryEmail', { ...full, recoveryEmail: undefined }],
      ['confirmsAdult', { ...full, confirmsAdult: false }],
      ['consentsToHealthData', { ...full, consentsToHealthData: undefined }],
      // #3515: a consent names the wording it was given to, and one the instance knows.
      ['healthDataConsentVersion', { ...full, healthDataConsentVersion: undefined }],
      ['healthDataConsentVersion', { ...full, healthDataConsentVersion: '1999-01-01' }],
      ['healthDataConsentVersion', { ...full, healthDataConsentVersion: 20261208 }],
    ] as const) {
      // Through JSON, as the wire carries it: a field set to undefined is not sent.
      const sent = JSON.parse(JSON.stringify(without)) as Record<string, unknown>;
      const refused = await w.signIn(await testDevice(), sent);
      expect(codeIn(refused), field).toBe('validation_failed');
      expect(fieldIn(refused), field).toBe(field);
    }
    expect(await w.freshRead((store) => store.anyAthlete())).toBe(false);

    const cat = await register(w, full);
    const read = await account(w, cat);
    expect(read.username).toBe('cat');
    expect(read.healthDataConsentedAt).toBe(Math.floor(w.clock.ms / 1000));
    // #3515: the wording beside the time, read back through the rider's own account.
    expect(read.healthDataConsentVersion).toBe(CURRENT_HEALTH_DATA_CONSENT_VERSION);
  });

  it('refuses an unknown wording on any instance, and keeps no version without a consent (#3515)', async () => {
    const w = await start({ usernames: 'on' });
    const refused = await w.signIn(await testDevice(), {
      consentsToHealthData: true,
      healthDataConsentVersion: 'not-a-version',
    });
    expect(codeIn(refused)).toBe('validation_failed');
    expect(fieldIn(refused)).toBe('healthDataConsentVersion');
    expect(await w.freshRead((store) => store.anyAthlete())).toBe(false);

    const without = await register(w, {
      healthDataConsentVersion: CURRENT_HEALTH_DATA_CONSENT_VERSION,
    });
    const read = await account(w, without);
    expect(read.healthDataConsentedAt).toBeNull();
    expect(read.healthDataConsentVersion).toBeNull();
  });

  it('lets a moderator’s key register on the hosted sign-up without it, as it registers in every mode', async () => {
    const owner = await testDevice();
    const w = await start({ usernames: 'required', moderators: { owner: owner.publicKey } });
    const signed = await w.signIn(owner);
    expect(signed.status, JSON.stringify(signed.body)).toBe(200);
  });
});

/** Every property name anywhere in a schema. */
function propertyNames(schema: Schema | undefined): string[] {
  if (schema === undefined || !('type' in schema)) return [];
  if (schema.type === 'array' && 'items' in schema) return propertyNames(schema.items);
  if ('properties' in schema) {
    return Object.entries(schema.properties).flatMap(([name, inner]) => [
      name,
      ...propertyNames(inner),
    ]);
  }
  return [];
}

describe('the username is never shown to another rider (#3509, D-2.2)', () => {
  it('is in no answer of any route that reaches another athlete, read from the route table', () => {
    const crossAthlete = ROUTES.filter((route) => route.reaches !== 'own');
    expect(crossAthlete.length).toBeGreaterThan(0);
    for (const route of crossAthlete) {
      const schema =
        route.response.contentType === 'application/json' || route.response.contentType === 'sealed'
          ? route.response.schema
          : undefined;
      expect(propertyNames(schema), `${route.method} ${route.path}`).not.toContain('username');
    }
  });

  it('is answered by exactly the rider’s own routes that say so, and no other', () => {
    const naming = ROUTES.filter((route) =>
      propertyNames(
        route.response.contentType === 'application/json' ? route.response.schema : undefined,
      ).includes('username'),
    ).map((route) => `${route.method} ${route.path}`);
    // Each answers the rider's own account, the caller's and nobody else's.
    expect(naming.sort()).toEqual([
      'GET /v1/auth/account',
      'POST /v1/auth/adult',
      'POST /v1/auth/health-data-consent',
      'POST /v1/auth/username',
    ]);
  });

  it('is not in what another rider reads of an athlete, nor in the room ticket’s name', async () => {
    const w = await start();
    const anna = await register(w, { username: 'anna-secret-name' });
    const bea = await register(w);
    const seen = await call(w, bea, 'GET', `/v1/athletes/${anna.athleteId}`);
    expect(seen.status).toBe(200);
    expect(JSON.stringify(seen.body)).not.toContain('anna-secret-name');
    // The ONE public projection every room, board and page is built on.
    const profile = await w.identity.profile(anna.athleteId);
    expect(JSON.stringify(profile)).not.toContain('anna-secret-name');
  });
});

describe('sign in by email on a new device (#3509, ADR 0105 D-2.3)', () => {
  it('mails a code to the established addresses of a username, which adds a key through the recovery route', async () => {
    const w = await start();
    const anna = await register(w, { username: 'anna' });
    await establish(w, anna, 'anna@example.org');
    const asked = await w.call('POST', '/v1/auth/recover/email', { body: { username: 'ANNA' } });
    expect(asked.status).toBe(204);
    await w.identity.mailSettled();
    const mailed = w.mail.at(-1)!;
    expect(mailed.address).toBe('anna@example.org');
    expect(mailed.text).toContain(mailed.token);

    const recovered = await recoverWith(w, mailed.token);
    expect(recovered.status, JSON.stringify(recovered.body)).toBe(200);
    expect((recovered.body as { athleteId: string }).athleteId).toBe(anna.athleteId);
    // Read back: the athlete now holds two keys.
    expect(await w.freshRead((store) => store.listDeviceKeys(anna.athleteId))).toHaveLength(2);
  });

  it('answers a username nobody holds exactly as one somebody does, and mails nobody', async () => {
    const w = await start();
    const anna = await register(w, { username: 'anna' });
    await establish(w, anna, 'anna@example.org');
    const known = await w.call('POST', '/v1/auth/recover/email', { body: { username: 'anna' } });
    const unknown = await w.call('POST', '/v1/auth/recover/email', {
      body: { username: 'nobody-here' },
    });
    expect(unknown).toEqual(known);
    await w.identity.mailSettled();
    expect(w.mail.map((each) => each.address)).toEqual(['anna@example.org']);
  });

  it('mails nothing to an address in its 7-day hold', async () => {
    const w = await start();
    const anna = await register(w, { username: 'anna' });
    await establish(w, anna, 'anna@example.org');
    // A second address, given and confirmed, and still held.
    await call(w, anna, 'POST', '/v1/auth/recovery-email', { address: 'new@example.org' });
    await call(w, anna, 'POST', '/v1/auth/recovery-email/confirm', {
      token: w.confirmations.at(-1)!.token,
    });
    await w.call('POST', '/v1/auth/recover/email', { body: { username: 'anna' } });
    await w.identity.mailSettled();
    expect(w.mail.map((each) => each.address)).toEqual(['anna@example.org']);
  });

  it('re-checks the address at redemption: a code mailed to an address since cleared adds nothing', async () => {
    const w = await start();
    const anna = await register(w, { username: 'anna' });
    await establish(w, anna, 'anna@example.org');
    await w.call('POST', '/v1/auth/recover/email', { body: { username: 'anna' } });
    await w.identity.mailSettled();
    const token = w.mail.at(-1)!.token;
    // Cleared with the step-up of a code mailed to that very address.
    const another = (await w.call('POST', '/v1/auth/recover/email', {
      body: { address: 'anna@example.org' },
    })) as Answer;
    expect(another.status).toBe(204);
    await w.identity.mailSettled();
    const cleared = await call(w, anna, 'POST', '/v1/auth/recovery-email/clear', {
      address: 'anna@example.org',
      emailToken: w.mail.at(-1)!.token,
    });
    expect(cleared.status, JSON.stringify(cleared.body)).toBe(204);
    expect(codeIn(await recoverWith(w, token))).toBe('address_unbound');
    expect(await w.freshRead((store) => store.listDeviceKeys(anna.athleteId))).toHaveLength(1);
  });

  it('refuses a body with both an address and a username, or neither', async () => {
    const w = await start();
    for (const body of [{}, { address: 'a@example.org', username: 'anna' }]) {
      expect(codeIn(await w.call('POST', '/v1/auth/recover/email', { body }))).toBe(
        'validation_failed',
      );
    }
  });
});

describe('a sign-in mail asked for by a username, counted per requester (#4190)', () => {
  /** `POST /v1/auth/recover/email` for `username`, sealed, through the real handler from `client`. */
  async function askFrom(w: IdentityInstance, username: string, client: string): Promise<Answer> {
    const answer = await sealedHandlerCall(
      w,
      { method: 'POST', path: '/v1/auth/recover/email', body: { username }, signer: null },
      client,
    );
    return { status: answer.reply?.status ?? answer.status, body: answer.body };
  }

  const STRANGER = '203.0.113.7';
  const RIDER = '198.51.100.1';
  const { signInMailsPerRequester, signInMailsPerUsername } = DEFAULT_LIMITS;

  it('still mails the rider when a stranger has spent their own allowance on the name, and the code adds the rider’s key', async () => {
    const w = await start();
    const anna = await register(w, { username: 'anna' });
    await establish(w, anna, 'anna@example.org');
    // More tries than the account's own allowance, from one address: past
    // the requester's limit each is refused, and none of those is counted
    // against the account.
    const tries = signInMailsPerUsername.limit + 2;
    const answers: unknown[] = [];
    for (let i = 0; i < tries; i += 1) answers.push(codeIn(await askFrom(w, 'anna', STRANGER)));
    expect(answers.filter((code) => code === 'rate_limited')).toHaveLength(
      tries - signInMailsPerRequester.limit,
    );
    await w.identity.mailSettled();
    const strangers = w.mail.length;
    expect(strangers).toBe(signInMailsPerRequester.limit);

    const asked = await askFrom(w, 'ANNA', RIDER);
    expect(asked.status, JSON.stringify(asked.body)).toBe(204);
    await w.identity.mailSettled();
    expect(w.mail).toHaveLength(strangers + 1);
    const mailed = w.mail.at(-1)!;
    expect(mailed.address).toBe('anna@example.org');
    // Read back through the route a new device uses: the code adds a key.
    const recovered = await recoverWith(w, mailed.token);
    expect(recovered.status, JSON.stringify(recovered.body)).toBe(200);
    expect(await w.freshRead((store) => store.listDeviceKeys(anna.athleteId))).toHaveLength(2);
  });

  it('bounds the mails one account is sent across every requester, until the hour moves on', async () => {
    const w = await start();
    const anna = await register(w, { username: 'anna' });
    await establish(w, anna, 'anna@example.org');
    for (let i = 0; i < signInMailsPerUsername.limit; i += 1) {
      expect((await askFrom(w, 'anna', `192.0.2.${i + 1}`)).status).toBe(204);
    }
    // A requester that has asked nothing yet is refused: the account's is spent.
    expect(codeIn(await askFrom(w, 'anna', RIDER))).toBe('rate_limited');
    await w.identity.mailSettled();
    expect(w.mail).toHaveLength(signInMailsPerUsername.limit);

    w.clock.ms =
      (Math.floor(w.clock.ms / signInMailsPerUsername.windowMs) + 1) *
      signInMailsPerUsername.windowMs;
    expect((await askFrom(w, 'anna', RIDER)).status).toBe(204);
    await w.identity.mailSettled();
    expect(w.mail).toHaveLength(signInMailsPerUsername.limit + 1);
  });

  it('answers a name nobody holds exactly as a held one, under each limit, and mails nobody for it', async () => {
    const w = await start();
    const anna = await register(w, { username: 'anna' });
    await establish(w, anna, 'anna@example.org');
    const known: Answer[] = [];
    const unknown: Answer[] = [];
    for (let i = 0; i < signInMailsPerRequester.limit + 1; i += 1) {
      known.push(await askFrom(w, 'anna', STRANGER));
      unknown.push(await askFrom(w, 'nobody-here', STRANGER));
    }
    expect(codeIn(known.at(-1)!)).toBe('rate_limited');
    expect(unknown).toEqual(known);
    await w.identity.mailSettled();
    expect(new Set(w.mail.map((each) => each.address))).toEqual(new Set(['anna@example.org']));
  });

  it('spends none of the name’s allowances on an ask refused for the client address’s own limit (#4288)', async () => {
    const perClient = signInMailsPerRequester.limit;
    const w = await start({
      limits: { ...DEFAULT_LIMITS, challengePerAddress: { limit: perClient, windowMs: 60_000 } },
    });
    const anna = await register(w, { username: 'anna' });
    await establish(w, anna, 'anna@example.org');
    // The start of an hour, so the client address's minute ends inside the
    // hour the name's counts are taken in.
    w.clock.ms =
      (Math.floor(w.clock.ms / signInMailsPerUsername.windowMs) + 1) *
      signInMailsPerUsername.windowMs;
    const mailedBefore = w.mail.length;
    // The stranger's address spends its minute on names nobody holds.
    for (let i = 0; i < perClient; i += 1) {
      expect((await askFrom(w, `nobody-${i}`, STRANGER)).status).toBe(204);
    }
    for (let i = 0; i < signInMailsPerRequester.limit; i += 1) {
      expect(codeIn(await askFrom(w, 'anna', STRANGER))).toBe('rate_limited');
    }
    await w.identity.mailSettled();
    expect(w.mail).toHaveLength(mailedBefore);

    // The next minute, the same hour: the requester's allowance for the name
    // is whole, because nothing refused above was counted against it.
    w.clock.ms += 60_000;
    for (let i = 0; i < signInMailsPerRequester.limit; i += 1) {
      const asked = await askFrom(w, 'anna', STRANGER);
      expect(asked.status, JSON.stringify(asked.body)).toBe(204);
    }
    await w.identity.mailSettled();
    expect(w.mail).toHaveLength(mailedBefore + signInMailsPerRequester.limit);
    expect(w.mail.at(-1)!.address).toBe('anna@example.org');
  });

  it('forgets the requester it counted once the hour ends, with no further request', async () => {
    const w = await start();
    // The start of an hour, so the client address's minute has ended before
    // the hour does (#4288).
    w.clock.ms =
      (Math.floor(w.clock.ms / signInMailsPerRequester.windowMs) + 1) *
      signInMailsPerRequester.windowMs;
    expect((await askFrom(w, 'anna', STRANGER)).status).toBe(204);
    const hourEnd =
      (Math.floor(w.clock.ms / signInMailsPerRequester.windowMs) + 1) *
      signInMailsPerRequester.windowMs;
    w.clock.ms = hourEnd - 1;
    w.identity.sweepRateLimits();
    // #4288: exactly the two hour-long keys the ask counted, the requester's
    // ask of the name and the name: one held by a limiter the identity does
    // not list is neither counted here nor swept. The client address's
    // minute-long count has already gone.
    expect(w.identity.heldRateLimitKeys()).toBe(2);
    w.clock.ms = hourEnd;
    w.identity.sweepRateLimits();
    expect(w.identity.heldRateLimitKeys()).toBe(0);
  });
});

describe('a recovery or billing mail asked for by an address or a name, counted per requester (#4201)', () => {
  /** `POST /v1/auth/recover/email` for `address`, sealed, through the real handler from `client`. */
  async function recoveryFrom(
    w: IdentityInstance,
    address: string,
    client: string,
  ): Promise<Answer> {
    const answer = await sealedHandlerCall(
      w,
      { method: 'POST', path: '/v1/auth/recover/email', body: { address }, signer: null },
      client,
    );
    return { status: answer.reply?.status ?? answer.status, body: answer.body };
  }

  /** `POST /v1/billing/mail` with `body`, in plaintext, through the real handler from `client`. */
  async function billingFrom(
    w: IdentityInstance,
    body: { address: string } | { username: string },
    client: string,
  ): Promise<Answer> {
    const response = await w.instance.handler(
      new Request('http://instance.invalid/v1/billing/mail', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      }),
      { address: client },
    );
    const text = await response.text();
    return { status: response.status, body: text === '' ? null : (JSON.parse(text) as unknown) };
  }

  const STRANGER = '203.0.113.7';
  const RIDER = '198.51.100.1';
  const ADDRESS = 'anna@example.org';
  const { emailRecoveryPerRequester, emailRecoveryPerAddress } = DEFAULT_LIMITS;
  const nextHour = (ms: number) =>
    (Math.floor(ms / emailRecoveryPerAddress.windowMs) + 1) * emailRecoveryPerAddress.windowMs;

  /** Anna, with `ADDRESS` established, at the start of an hour. */
  async function anna(w: IdentityInstance): Promise<Key> {
    const key = await register(w, { username: 'anna' });
    await establish(w, key, ADDRESS);
    // The start of an hour, so every count below is taken in one hour.
    w.clock.ms = nextHour(w.clock.ms);
    return key;
  }

  it('the allowance is larger for the account than for one requester', () => {
    expect(emailRecoveryPerAddress.limit).toBeGreaterThan(emailRecoveryPerRequester.limit);
    // As chosen (maintainer decision 2026-12-17) and as the operator doc and
    // ADR 0047's amendment say: two requesters' worth, 6 and 3.
    expect(emailRecoveryPerAddress.limit).toBe(2 * emailRecoveryPerRequester.limit);
    expect(emailRecoveryPerAddress.windowMs).toBe(emailRecoveryPerRequester.windowMs);
  });

  it('still mails the rider a recovery code when a stranger has spent their own allowance on the address, and the code adds the rider’s key', async () => {
    const w = await start();
    const key = await anna(w);
    // More tries than the account's own allowance, from one address: past
    // the requester's limit each is refused, and none of those is counted
    // against the address.
    const tries = emailRecoveryPerAddress.limit + 2;
    const answers: unknown[] = [];
    for (let i = 0; i < tries; i += 1)
      answers.push(codeIn(await recoveryFrom(w, ADDRESS, STRANGER)));
    expect(answers.filter((code) => code === 'rate_limited')).toHaveLength(
      tries - emailRecoveryPerRequester.limit,
    );
    await w.identity.mailSettled();
    const strangers = w.mail.length;
    expect(strangers).toBe(emailRecoveryPerRequester.limit);

    const asked = await recoveryFrom(w, 'Anna@Example.org', RIDER);
    expect(asked.status, JSON.stringify(asked.body)).toBe(204);
    await w.identity.mailSettled();
    expect(w.mail).toHaveLength(strangers + 1);
    const mailed = w.mail.at(-1)!;
    expect(mailed.address).toBe(ADDRESS);
    // Read back through the route a new device uses: the code adds a key.
    const recovered = await recoverWith(w, mailed.token);
    expect(recovered.status, JSON.stringify(recovered.body)).toBe(200);
    expect(await w.freshRead((store) => store.listDeviceKeys(key.athleteId))).toHaveLength(2);
  });

  it('bounds the recovery mails one address is sent across every requester, until the hour moves on', async () => {
    const w = await start();
    await anna(w);
    for (let i = 0; i < emailRecoveryPerAddress.limit; i += 1) {
      expect((await recoveryFrom(w, ADDRESS, `192.0.2.${i + 1}`)).status).toBe(204);
    }
    // A requester that has asked nothing yet is refused: the address's is spent.
    expect(codeIn(await recoveryFrom(w, ADDRESS, RIDER))).toBe('rate_limited');
    await w.identity.mailSettled();
    expect(w.mail).toHaveLength(emailRecoveryPerAddress.limit);

    w.clock.ms = nextHour(w.clock.ms);
    expect((await recoveryFrom(w, ADDRESS, RIDER)).status).toBe(204);
    await w.identity.mailSettled();
    expect(w.mail).toHaveLength(emailRecoveryPerAddress.limit + 1);
  });

  it('answers an address nobody holds exactly as a held one, under each limit, and mails nobody for it', async () => {
    const w = await start();
    await anna(w);
    const known: Answer[] = [];
    const unknown: Answer[] = [];
    for (let i = 0; i < emailRecoveryPerRequester.limit + 1; i += 1) {
      known.push(await recoveryFrom(w, ADDRESS, STRANGER));
      unknown.push(await recoveryFrom(w, 'nobody@example.org', STRANGER));
    }
    expect(codeIn(known.at(-1)!)).toBe('rate_limited');
    expect(unknown).toEqual(known);
    // Across requesters too: the address's own limit refuses both alike.
    for (let i = 0; i < emailRecoveryPerAddress.limit; i += 1) {
      known.push(await recoveryFrom(w, ADDRESS, `192.0.2.${i + 1}`));
      unknown.push(await recoveryFrom(w, 'nobody@example.org', `192.0.2.${i + 1}`));
    }
    expect(codeIn(known.at(-1)!)).toBe('rate_limited');
    expect(unknown).toEqual(known);
    await w.identity.mailSettled();
    expect(new Set(w.mail.map((each) => each.address))).toEqual(new Set([ADDRESS]));
  });

  it('spends none of an address’s allowances on an ask refused for the client address’s own limit', async () => {
    // Room in one minute for the requester's whole allowance of each kind.
    const perClient = 2 * emailRecoveryPerRequester.limit;
    const w = await start({
      tlsEndsOnBox: true,
      limits: { ...DEFAULT_LIMITS, challengePerAddress: { limit: perClient, windowMs: 60_000 } },
    });
    await anna(w);
    const mailedBefore = w.mail.length;
    // The stranger's address spends its minute on addresses nobody holds.
    for (let i = 0; i < perClient; i += 1) {
      expect((await recoveryFrom(w, `nobody-${i}@example.org`, STRANGER)).status).toBe(204);
    }
    for (let i = 0; i < emailRecoveryPerRequester.limit; i += 1) {
      expect(codeIn(await recoveryFrom(w, ADDRESS, STRANGER))).toBe('rate_limited');
      expect(codeIn(await billingFrom(w, { address: ADDRESS }, STRANGER))).toBe('rate_limited');
    }
    await w.identity.mailSettled();
    expect(w.mail).toHaveLength(mailedBefore);

    // The next minute, the same hour: the requester's allowances for the
    // address are whole, because nothing refused above was counted against them.
    w.clock.ms += 60_000;
    for (let i = 0; i < emailRecoveryPerRequester.limit; i += 1) {
      const recovery = await recoveryFrom(w, ADDRESS, STRANGER);
      expect(recovery.status, JSON.stringify(recovery.body)).toBe(204);
      const billing = await billingFrom(w, { address: ADDRESS }, STRANGER);
      expect(billing.status, JSON.stringify(billing.body)).toBe(204);
    }
    await w.identity.mailSettled();
    expect(w.mail).toHaveLength(mailedBefore + 2 * emailRecoveryPerRequester.limit);
  });

  it('forgets the requester and the address it counted once the hour ends, with no further request', async () => {
    const w = await start();
    w.clock.ms = nextHour(w.clock.ms);
    expect((await recoveryFrom(w, ADDRESS, STRANGER)).status).toBe(204);
    const hourEnd = nextHour(w.clock.ms);
    w.clock.ms = hourEnd - 1;
    w.identity.sweepRateLimits();
    // Exactly the two hour-long keys the ask counted, the requester's ask of
    // the address and the address; the client address's minute has gone.
    expect(w.identity.heldRateLimitKeys()).toBe(2);
    w.clock.ms = hourEnd;
    w.identity.sweepRateLimits();
    expect(w.identity.heldRateLimitKeys()).toBe(0);
  });

  describe.each([
    ['an address', { address: ADDRESS }, { address: 'nobody@example.org' }],
    ['a username', { username: 'anna' }, { username: 'nobody-here' }],
  ] as const)('a billing mail by %s', (_, held, unheld) => {
    it('still mails the rider when a stranger has spent their own allowance, and the code opens a billing session', async () => {
      const w = await start({ tlsEndsOnBox: true });
      await anna(w);
      const tries = emailRecoveryPerAddress.limit + 2;
      const answers: unknown[] = [];
      for (let i = 0; i < tries; i += 1) answers.push(codeIn(await billingFrom(w, held, STRANGER)));
      expect(answers.filter((code) => code === 'rate_limited')).toHaveLength(
        tries - emailRecoveryPerRequester.limit,
      );
      await w.identity.mailSettled();
      const strangers = w.mail.length;
      expect(strangers).toBe(emailRecoveryPerRequester.limit);

      const asked = await billingFrom(w, held, RIDER);
      expect(asked.status, JSON.stringify(asked.body)).toBe(204);
      await w.identity.mailSettled();
      expect(w.mail).toHaveLength(strangers + 1);
      const mailed = w.mail.at(-1)!;
      expect(mailed.address).toBe(ADDRESS);
      expect(mailed.subject).toBe(billingMailText(mailed.token).subject);
      // Read back through the route the account page uses: the code is spent for a session.
      const spent = await w.call('POST', '/v1/billing/session', {
        body: { token: mailed.token },
        plain: true,
      });
      expect(spent.status, JSON.stringify(spent.body)).toBe(200);
    });

    it('bounds the mails across every requester, until the hour moves on', async () => {
      const w = await start({ tlsEndsOnBox: true });
      await anna(w);
      for (let i = 0; i < emailRecoveryPerAddress.limit; i += 1) {
        expect((await billingFrom(w, held, `192.0.2.${i + 1}`)).status).toBe(204);
      }
      expect(codeIn(await billingFrom(w, held, RIDER))).toBe('rate_limited');
      await w.identity.mailSettled();
      expect(w.mail).toHaveLength(emailRecoveryPerAddress.limit);

      w.clock.ms = nextHour(w.clock.ms);
      expect((await billingFrom(w, held, RIDER)).status).toBe(204);
      await w.identity.mailSettled();
      expect(w.mail).toHaveLength(emailRecoveryPerAddress.limit + 1);
    });

    it('answers what nobody holds exactly as what Anna holds, under each limit, and mails nobody for it', async () => {
      const w = await start({ tlsEndsOnBox: true });
      await anna(w);
      const known: Answer[] = [];
      const unknown: Answer[] = [];
      for (let i = 0; i < emailRecoveryPerRequester.limit + 1; i += 1) {
        known.push(await billingFrom(w, held, STRANGER));
        unknown.push(await billingFrom(w, unheld, STRANGER));
      }
      for (let i = 0; i < emailRecoveryPerAddress.limit; i += 1) {
        known.push(await billingFrom(w, held, `192.0.2.${i + 1}`));
        unknown.push(await billingFrom(w, unheld, `192.0.2.${i + 1}`));
      }
      expect(codeIn(known.at(-1)!)).toBe('rate_limited');
      expect(unknown).toEqual(known);
      await w.identity.mailSettled();
      expect(new Set(w.mail.map((each) => each.address))).toEqual(new Set([ADDRESS]));
    });
  });

  it('counts a billing mail apart from a recovery mail for the same address and requester', async () => {
    const w = await start({ tlsEndsOnBox: true });
    await anna(w);
    for (let i = 0; i < emailRecoveryPerRequester.limit; i += 1) {
      expect((await recoveryFrom(w, ADDRESS, STRANGER)).status).toBe(204);
    }
    expect(codeIn(await recoveryFrom(w, ADDRESS, STRANGER))).toBe('rate_limited');
    const billed = await billingFrom(w, { address: ADDRESS }, STRANGER);
    expect(billed.status, JSON.stringify(billed.body)).toBe(204);
  });

  it('counts a billing mail apart from a recovery mail for the same address across every requester, each way', async () => {
    // The address's recovery allowance spent from as many requesters, then a
    // billing mail for it from one more: it is still mailed.
    const recoveredFirst = await start({ tlsEndsOnBox: true });
    await anna(recoveredFirst);
    for (let i = 0; i < emailRecoveryPerAddress.limit; i += 1) {
      expect((await recoveryFrom(recoveredFirst, ADDRESS, `192.0.2.${i + 1}`)).status).toBe(204);
    }
    expect(codeIn(await recoveryFrom(recoveredFirst, ADDRESS, RIDER))).toBe('rate_limited');
    const billed = await billingFrom(recoveredFirst, { address: ADDRESS }, RIDER);
    expect(billed.status, JSON.stringify(billed.body)).toBe(204);
    await recoveredFirst.identity.mailSettled();
    expect(recoveredFirst.mail).toHaveLength(emailRecoveryPerAddress.limit + 1);

    // And the reverse: the billing allowance spent, then a recovery mail.
    const billedFirst = await start({ tlsEndsOnBox: true });
    await anna(billedFirst);
    for (let i = 0; i < emailRecoveryPerAddress.limit; i += 1) {
      expect(
        (await billingFrom(billedFirst, { address: ADDRESS }, `192.0.2.${i + 1}`)).status,
      ).toBe(204);
    }
    expect(codeIn(await billingFrom(billedFirst, { address: ADDRESS }, RIDER))).toBe(
      'rate_limited',
    );
    const recovered = await recoveryFrom(billedFirst, ADDRESS, RIDER);
    expect(recovered.status, JSON.stringify(recovered.body)).toBe(204);
    await billedFirst.identity.mailSettled();
    expect(billedFirst.mail).toHaveLength(emailRecoveryPerAddress.limit + 1);
  });

  describe.each([
    ['a recovery mail', (w: IdentityInstance, client: string) => recoveryFrom(w, ADDRESS, client)],
    [
      'a billing mail',
      (w: IdentityInstance, client: string) => billingFrom(w, { address: ADDRESS }, client),
    ],
  ] as const)('%s from IPv6 client addresses', (_, ask) => {
    it('counts two client addresses in one /64 as one requester, and one in another /64 apart', async () => {
      const w = await start({ tlsEndsOnBox: true });
      await anna(w);
      // Alternating between two addresses of one /64 spends one allowance.
      const sameRange = ['2001:db8:1:2::a', '2001:db8:1:2:ffff::b'];
      for (let i = 0; i < emailRecoveryPerRequester.limit; i += 1) {
        expect((await ask(w, sameRange[i % 2]!)).status).toBe(204);
      }
      expect(codeIn(await ask(w, sameRange[0]!))).toBe('rate_limited');
      expect(codeIn(await ask(w, sameRange[1]!))).toBe('rate_limited');
      // A client in the next /64 is another requester, with its own.
      expect((await ask(w, '2001:db8:1:3::a')).status).toBe(204);
      await w.identity.mailSettled();
      expect(w.mail).toHaveLength(emailRecoveryPerRequester.limit + 1);
    });
  });
});

describe('a mail’s link (#3509, ADR 0105 D-2.3)', () => {
  it('is an https: link on the instance’s own origin with the code in the fragment, only where TLS ends on the box', async () => {
    const w = await start({ tlsEndsOnBox: true });
    const anna = await register(w, { username: 'anna' });
    await call(w, anna, 'POST', '/v1/auth/recovery-email', { address: 'anna@example.org' });
    const confirmation = w.confirmations.at(-1)!;
    const confirmLink = new URL(/https:\/\/\S+/.exec(confirmation.text)![0]);
    expect(confirmLink.origin).toBe(TEST_ORIGIN);
    expect(confirmLink.pathname).toBe(CONFIRM_LINK_PATH);
    expect(confirmLink.search).toBe('');
    expect(confirmLink.hash).toBe(`#${confirmation.token}`);
    expect(confirmation.text).toContain(`Your confirmation code: ${confirmation.token}`);

    await call(w, anna, 'POST', '/v1/auth/recovery-email/confirm', { token: confirmation.token });
    w.clock.ms += HOLD_MS + 60_000;
    await w.call('POST', '/v1/auth/recover/email', { body: { username: 'anna' } });
    await w.identity.mailSettled();
    const recovery = w.mail.at(-1)!;
    const recoverLink = new URL(/https:\/\/\S+/.exec(recovery.text)![0]);
    expect(`${recoverLink.origin}${recoverLink.pathname}${recoverLink.search}`).toBe(
      `${TEST_ORIGIN}${RECOVER_LINK_PATH}`,
    );
    expect(recoverLink.hash).toBe(`#${recovery.token}`);
    expect(recovery.text).toContain(`Your recovery code: ${recovery.token}`);
  });

  it('is in no mail where the operator did not declare TLS on the box', async () => {
    const w = await start();
    const anna = await register(w);
    await call(w, anna, 'POST', '/v1/auth/recovery-email', { address: 'anna@example.org' });
    expect(w.confirmations.at(-1)!.text).not.toMatch(/https?:|\/\//);
  });

  it('is never on an origin that is not https:, whatever the operator declares', () => {
    expect(mailLinkBase('https://ride.example', true)).toBe('https://ride.example');
    expect(mailLinkBase('https://ride.example', false)).toBeUndefined();
    expect(mailLinkBase('http://127.0.0.1:8080', true)).toBeUndefined();
    expect(mailLinkBase('not a url', true)).toBeUndefined();
  });
});

describe('the page a link opens (#3509, ADR 0105 D-2.3)', () => {
  it('sends no-referrer, no-store and a policy that runs only its own script, and loads nothing from another origin', async () => {
    const w = await start({ tlsEndsOnBox: true });
    for (const path of [RECOVER_LINK_PATH, CONFIRM_LINK_PATH]) {
      const response = await fetch(`${w.url}${path}`);
      expect(response.status).toBe(200);
      expect(response.headers.get('referrer-policy')).toBe('no-referrer');
      expect(response.headers.get('cache-control')).toBe('no-store');
      const policy = response.headers.get('content-security-policy') ?? '';
      expect(policy).toContain("default-src 'none'");
      expect(policy).toContain(`script-src 'sha256-${PAGE_SCRIPT_SHA256}'`);
      expect(policy).toContain("form-action 'none'");
      const html = await response.text();
      // No resource of any kind from anywhere: no src, no URL, no form, and
      // no href but the skip link's to this page's own main (#4006).
      expect(html).not.toMatch(
        new RegExp(
          `\\ssrc=|\\shref="(?!#${PAGE_MAIN_ID}")|https?:|\\/\\/|<form|<link|<img|<iframe`,
          'i',
        ),
      );
      expect(html).toContain(`<script>${PAGE_SCRIPT}</script>`);
    }
  });

  it('never shows the skip link’s own fragment as the rider’s code (#4047)', async () => {
    const w = await start({ tlsEndsOnBox: true });
    // The page's own script, run with the address a rider has after using
    // the page's own skip link, as the served page names it.
    const show = (hash: string): string => {
      const shown = { textContent: 'not shown' };
      runInNewContext(PAGE_SCRIPT, {
        location: { hash, pathname: RECOVER_LINK_PATH },
        document: { getElementById: (id: string) => (id === 'code' ? shown : null) },
        history: { replaceState: () => undefined },
      });
      return shown.textContent;
    };
    // The harness is sound: a code in the fragment is shown.
    expect(show('#abcd-1234')).toBe('abcd-1234');
    for (const path of [RECOVER_LINK_PATH, CONFIRM_LINK_PATH]) {
      const html = await (await fetch(`${w.url}${path}`)).text();
      const skip = /<a class="skip" href="(#[^"]*)">/.exec(html)?.[1];
      expect(skip, path).toBeDefined();
      expect(show(skip ?? ''), path).toBe('not shown');
    }
  });

  it('allows exactly the script it serves: the policy’s hash is the script’s', () => {
    const hash = createHash('sha256').update(PAGE_SCRIPT).digest('base64');
    expect(hash).toBe(PAGE_SCRIPT_SHA256);
    expect(MAIL_LINK_PAGE_HEADERS['content-security-policy']).toContain(hash);
  });

  it('changes nothing when a link is opened: a GET writes no byte, and the code still works after', async () => {
    const w = await start({ tlsEndsOnBox: true });
    const anna = await register(w, { username: 'anna' });
    await establish(w, anna, 'anna@example.org');
    await w.call('POST', '/v1/auth/recover/email', { body: { username: 'anna' } });
    await w.identity.mailSettled();
    const mailed = w.mail.at(-1)!;
    const link = /https:\/\/\S+/.exec(mailed.text)![0];
    const before = await w.databaseBytes();
    const opened = await fetch(`${w.url}${new URL(link).pathname}${new URL(link).hash}`);
    expect(opened.status).toBe(200);
    expect(await opened.text()).not.toContain(mailed.token);
    expect(await w.databaseBytes()).toBe(before);
    expect(
      (await w.freshRead((store) => store.listEmailRecoveryTokens(anna.athleteId))).every(
        (token) => token.usedAt === null,
      ),
    ).toBe(true);
    expect((await recoverWith(w, mailed.token)).status).toBe(200);
  });
});

describe('the billing token (#3509, ADR 0105 D-2.3, ADR 0106 D-5.1)', () => {
  async function billed(w: IdentityInstance): Promise<{ anna: Key; token: string }> {
    const anna = await register(w, { username: 'anna' });
    await establish(w, anna, 'anna@example.org');
    const asked = await w.call('POST', '/v1/billing/mail', {
      body: { username: 'anna' },
      plain: true,
    });
    expect(asked.status, JSON.stringify(asked.body)).toBe(204);
    await w.identity.mailSettled();
    const mailed = w.mail.at(-1)!;
    expect(mailed.subject).toBe(billingMailText(mailed.token).subject);
    return { anna, token: mailed.token };
  }

  it('counts every try at a code per client address, so a flood of guesses is refused before the store', async () => {
    const w = await start({
      tlsEndsOnBox: true,
      limits: { ...DEFAULT_LIMITS, confirmationsPerAddress: { limit: 2, windowMs: 10 * 60_000 } },
    });
    const { token } = await billed(w);
    const guess = (body: unknown) => w.call('POST', '/v1/billing/session', { body, plain: true });
    expect(codeIn(await guess({ token: 'wrong-wrong-wrong' }))).toBe('code_unknown');
    expect(codeIn(await guess({ token: 'wrong-wrong-wrong' }))).toBe('code_unknown');
    // Over the limit even the right code is refused, and spent nothing.
    expect(codeIn(await guess({ token }))).toBe('rate_limited');
    w.clock.ms += 10 * 60_000 + 1;
    expect((await guess({ token })).status).toBe(200);
  });

  it('forgets the client address it counted once its window ends, with no further request (#3918)', async () => {
    const w = await start({ tlsEndsOnBox: true });
    const window = DEFAULT_LIMITS.confirmationsPerAddress.windowMs;
    expect(w.identity.heldRateLimitKeys()).toBe(0);
    const tried = await w.call('POST', '/v1/billing/session', {
      body: { token: 'wrong-wrong-wrong' },
      plain: true,
    });
    expect(codeIn(tried)).toBe('code_unknown');
    // The billing try's count of the client address, and nothing else.
    expect(w.identity.heldRateLimitKeys()).toBe(1);
    w.clock.ms += window + w.identity.rateLimitSweepPeriodMs;
    w.identity.sweepRateLimits();
    expect(w.identity.heldRateLimitKeys()).toBe(0);
  });

  it('is redeemed by a POST alone, once: a GET spends nothing', async () => {
    const w = await start({ tlsEndsOnBox: true });
    const { anna, token } = await billed(w);
    const got = await fetch(`${w.url}/v1/billing/session#${token}`);
    expect(got.status).not.toBe(200);
    const spent = await w.call('POST', '/v1/billing/session', { body: { token }, plain: true });
    expect(spent.status, JSON.stringify(spent.body)).toBe(200);
    const session = spent.body as { billingSession: string; expiresAt: number };
    // Read back through the store billing will read (#3517): the athlete's.
    const held = await w.freshRead(async (store) =>
      store.findBillingSession(
        createHash('sha256').update(session.billingSession).digest('hex'),
        Math.floor(w.clock.ms / 1000),
        Math.floor(w.clock.ms / 1000) - RECOVERY_ADDRESS_HOLD_SECONDS,
      ),
    );
    expect(held?.athleteId).toBe(anna.athleteId);
    expect(
      codeIn(await w.call('POST', '/v1/billing/session', { body: { token }, plain: true })),
    ).toBe('code_used');
  });

  it('opens a session the store answers only while it is good: unexpired, not suspended, its address still bound and established (#3918)', async () => {
    const w = await start({ tlsEndsOnBox: true });
    const { anna, token } = await billed(w);
    const spent = await w.call('POST', '/v1/billing/session', { body: { token }, plain: true });
    expect(spent.status, JSON.stringify(spent.body)).toBe(200);
    const session = spent.body as { billingSession: string; expiresAt: number };
    const sha = createHash('sha256').update(session.billingSession).digest('hex');
    const openedAt = Math.floor(w.clock.ms / 1000);
    const heldSinceNow = () => Math.floor(w.clock.ms / 1000) - RECOVERY_ADDRESS_HOLD_SECONDS;
    const find = (at = openedAt, heldSince = heldSinceNow()) =>
      w.freshRead((store) => store.findBillingSession(sha, at, heldSince));

    expect((await find())?.athleteId).toBe(anna.athleteId);
    // Expired: at its expiry and after.
    expect(await find(session.expiresAt - 1)).toMatchObject({ athleteId: anna.athleteId });
    expect(await find(session.expiresAt)).toBeUndefined();
    // Its address inside a hold, as one bound again after a clear would be.
    expect(await find(openedAt, 0)).toBeUndefined();

    // A second address of hers, established: it is not the one the session
    // was opened by, so it does not keep the session alive.
    await establish(w, anna, 'anna.second@example.org');
    expect((await find())?.athleteId).toBe(anna.athleteId);
    // Its own address cleared: no longer bound to her.
    await w.call('POST', '/v1/auth/recover/email', { body: { address: 'anna@example.org' } });
    await w.identity.mailSettled();
    const cleared = await call(w, anna, 'POST', '/v1/auth/recovery-email/clear', {
      address: 'anna@example.org',
      emailToken: w.mail.at(-1)!.token,
    });
    expect(cleared.status, JSON.stringify(cleared.body)).toBe(204);
    expect(await find()).toBeUndefined();
  });

  it('opens a session the store stops answering once its athlete is suspended (#3918)', async () => {
    const w = await start({ tlsEndsOnBox: true });
    const { anna, token } = await billed(w);
    const bea = await register(w);
    const spent = await w.call('POST', '/v1/billing/session', { body: { token }, plain: true });
    const session = spent.body as { billingSession: string };
    const sha = createHash('sha256').update(session.billingSession).digest('hex');
    const at = Math.floor(w.clock.ms / 1000);
    const find = () =>
      w.freshRead((store) => store.findBillingSession(sha, at, at - RECOVERY_ADDRESS_HOLD_SECONDS));
    expect((await find())?.athleteId).toBe(anna.athleteId);
    await w.freshRead((store) =>
      store.moderate({
        action: 'suspend',
        actorAthleteId: bea.athleteId,
        targetAthleteId: anna.athleteId,
        reportId: null,
        reason: 'Synthetic',
        at,
      }),
    );
    expect(await find()).toBeUndefined();
  });

  it('opens a session the store answers while its rider awaits approval, as a sign-in is, and never once the registration is refused (#3942)', async () => {
    const w = await start({ tlsEndsOnBox: true, registration: 'approval' });
    const { anna, token } = await billed(w);
    const bea = await register(w);
    const spent = await w.call('POST', '/v1/billing/session', { body: { token }, plain: true });
    expect(spent.status, JSON.stringify(spent.body)).toBe(200);
    const session = spent.body as { billingSession: string };
    const sha = createHash('sha256').update(session.billingSession).digest('hex');
    const at = Math.floor(w.clock.ms / 1000);
    const find = () =>
      w.freshRead((store) => store.findBillingSession(sha, at, at - RECOVERY_ADDRESS_HOLD_SECONDS));
    expect(await w.freshRead((store) => store.getAthlete(anna.athleteId))).toMatchObject({
      registrationState: 'pending',
    });
    expect((await find())?.athleteId).toBe(anna.athleteId);
    await w.freshRead((store) =>
      store.moderate({
        action: 'refuse_registration',
        actorAthleteId: bea.athleteId,
        targetAthleteId: anna.athleteId,
        reportId: null,
        reason: 'Synthetic',
        at,
      }),
    );
    expect(await w.freshRead((store) => store.getAthlete(anna.athleteId))).toMatchObject({
      registrationState: 'refused',
      suspendedAt: null,
    });
    expect(await find()).toBeUndefined();
  });

  it('expires', async () => {
    const w = await start({ tlsEndsOnBox: true });
    const { token } = await billed(w);
    w.clock.ms += BILLING_TOKEN_LIFETIME_SECONDS * 1000;
    expect(
      codeIn(await w.call('POST', '/v1/billing/session', { body: { token }, plain: true })),
    ).toBe('code_expired');
  });

  it('cannot add a device key, recover, or confirm an address', async () => {
    const w = await start({ tlsEndsOnBox: true });
    const { anna, token } = await billed(w);
    expect(codeIn(await recoverWith(w, token))).toBe('code_unknown');
    expect(codeIn(await call(w, anna, 'POST', '/v1/auth/recovery-email/confirm', { token }))).toBe(
      'code_unknown',
    );
    expect(await w.freshRead((store) => store.listDeviceKeys(anna.athleteId))).toHaveLength(1);
    // And a recovery code is no billing code.
    await w.call('POST', '/v1/auth/recover/email', { body: { username: 'anna' } });
    await w.identity.mailSettled();
    expect(
      codeIn(
        await w.call('POST', '/v1/billing/session', {
          body: { token: w.mail.at(-1)!.token },
          plain: true,
        }),
      ),
    ).toBe('code_unknown');
  });

  it('opens a session that no route taking a session accepts, read from the route table (#3918)', async () => {
    const w = await start({ tlsEndsOnBox: true });
    const { anna, token } = await billed(w);
    const spent = await w.call('POST', '/v1/billing/session', { body: { token }, plain: true });
    const billingSession = (spent.body as { billingSession: string }).billingSession;
    // Every route the table says takes a session: sync, history, analysis,
    // account, rooms and the rest, so a route added later is walked too.
    const sessionRoutes = ROUTES.filter((route) => route.auth === 'session');
    expect(sessionRoutes.length).toBeGreaterThan(50);
    for (const route of sessionRoutes) {
      const path = route.path.replace(/\{[^}]+\}/g, 'x');
      const answered = await w.call(route.method, path, {
        token: billingSession,
        signer: anna.device,
        ...(route.method === 'GET' || route.method === 'DELETE' ? {} : { body: {} }),
      });
      expect(answered.status, `${route.method} ${route.path}`).toBe(401);
    }
    // And the rider's own session is still accepted, so the 401s are the
    // billing session's and not the harness's.
    expect((await call(w, anna, 'GET', '/v1/auth/session')).status).toBe(200);
  });

  it('re-checks its address when spent, as every mailed token is', async () => {
    const w = await start({ tlsEndsOnBox: true });
    const { anna, token } = await billed(w);
    await w.call('POST', '/v1/auth/recover/email', { body: { address: 'anna@example.org' } });
    await w.identity.mailSettled();
    await call(w, anna, 'POST', '/v1/auth/recovery-email/clear', {
      address: 'anna@example.org',
      emailToken: w.mail.at(-1)!.token,
    });
    expect(
      codeIn(await w.call('POST', '/v1/billing/session', { body: { token }, plain: true })),
    ).toBe('address_unbound');
  });

  it('answers an unknown username or address as a known one, and mails nobody', async () => {
    const w = await start({ tlsEndsOnBox: true });
    const anna = await register(w, { username: 'anna' });
    await establish(w, anna, 'anna@example.org');
    const known = await w.call('POST', '/v1/billing/mail', {
      body: { address: 'anna@example.org' },
      plain: true,
    });
    const unknown = await w.call('POST', '/v1/billing/mail', {
      body: { address: 'nobody@example.org' },
      plain: true,
    });
    expect(unknown).toEqual(known);
    await w.identity.mailSettled();
    expect(w.mail.map((each) => each.address)).toEqual(['anna@example.org']);
  });

  it('is held to the per-athlete daily cap while the day’s recovery share is under pressure', async () => {
    const sent: string[] = [];
    let capped = 0;
    const w = await start({
      tlsEndsOnBox: true,
      limits: {
        ...DEFAULT_LIMITS,
        registrationPerAddress: { limit: 10_000, windowMs: 60_000 },
        sealedPerSession: { limit: 10_000, windowMs: 60_000 },
        sessionlessSealedPerAddress: { limit: 10_000, windowMs: 60_000 },
        confirmationRequestsPerAthletePerDay: 10_000,
        recoveryMailsPerAthletePerDay: 1,
      },
      emailRecovery: () => ({
        send: (_address, token) => {
          sent.push(token);
          return Promise.resolve();
        },
        confirm: () => Promise.resolve(),
        notice: () => Promise.resolve(),
        recoveryUnderPressure: () => Promise.resolve(true),
        recoveryCapped: () => {
          capped += 1;
        },
      }),
    });
    const anna = await register(w, { username: 'anna' });
    await w.freshRead(async (store) => {
      // Bound and established without a mail: the store's own confirmation.
      await store.putEmailConfirmation({
        tokenSha256: 'f'.repeat(64),
        athleteId: anna.athleteId,
        address: 'anna@example.org',
        expiresAt: Math.floor(w.clock.ms / 1000) + 60,
        requestedByKey: anna.device.publicKey,
      });
      await store.confirmRecoveryEmail(
        anna.athleteId,
        'f'.repeat(64),
        Math.floor(w.clock.ms / 1000),
        anna.device.publicKey,
        2,
      );
    });
    w.clock.ms += HOLD_MS + 60_000;
    for (const body of [{ username: 'anna' }, { address: 'anna@example.org' }]) {
      await w.call('POST', '/v1/billing/mail', { body, plain: true });
    }
    await w.identity.mailSettled();
    expect(sent).toHaveLength(1);
    expect(capped).toBe(1);
  });

  it('is not asked for by username where the instance takes none, even for a name the store still holds (#3918)', async () => {
    const w = await start({ tlsEndsOnBox: true, usernames: 'off' });
    const anna = await register(w);
    await establish(w, anna, 'anna@example.org');
    // A name kept from when usernames were on.
    expect(
      await w.freshRead((store) =>
        store.setUsername(anna.athleteId, 'anna', 1, anna.device.publicKey),
      ),
    ).toBe('set');
    const asked = await w.call('POST', '/v1/billing/mail', {
      body: { username: 'anna' },
      plain: true,
    });
    expect(asked.status).toBe(400);
    expect(fieldIn(asked)).toBe('username');
    await w.identity.mailSettled();
    expect(w.mail).toEqual([]);
    // By address it still goes.
    await w.call('POST', '/v1/billing/mail', {
      body: { address: 'anna@example.org' },
      plain: true,
    });
    await w.identity.mailSettled();
    expect(w.mail.map((each) => each.address)).toEqual(['anna@example.org']);
  });

  it('is not served where mail links are off', async () => {
    const w = await start();
    expect(
      codeIn(await w.call('POST', '/v1/billing/mail', { body: { username: 'anna' }, plain: true })),
    ).toBe('not_found');
    expect(
      codeIn(await w.call('POST', '/v1/billing/session', { body: { token: 'x' }, plain: true })),
    ).toBe('not_found');
  });
});

describe('every mail carries the typed code (#3509)', () => {
  it('with a link and without', () => {
    const link = `${TEST_ORIGIN}${RECOVER_LINK_PATH}#abcd-efgh-jkmn`;
    for (const mail of [
      recoveryMailText('abcd-efgh-jkmn'),
      recoveryMailText('abcd-efgh-jkmn', link),
      confirmationMailText('abcd-efgh-jkmn', 1_790_000_000),
      confirmationMailText('abcd-efgh-jkmn', 1_790_000_000, link),
      billingMailText('abcd-efgh-jkmn'),
    ]) {
      expect(mail.text).toMatch(/code: abcd-efgh-jkmn$/m);
    }
    expect(billingMailText('abcd-efgh-jkmn').text).not.toMatch(/https?:|\/\//);
  });
});

describe('the account export and deletion (#3509)', () => {
  it('exports the username, the consent and the addresses, and deleting the account frees the name', async () => {
    const w = await start({ usernames: 'required' });
    const anna = await register(w, {
      username: 'anna',
      recoveryEmail: 'anna@example.org',
      confirmsAdult: true,
      consentsToHealthData: true,
      healthDataConsentVersion: CURRENT_HEALTH_DATA_CONSENT_VERSION,
    });
    await call(w, anna, 'POST', '/v1/auth/recovery-email/confirm', {
      token: w.confirmations.at(-1)!.token,
    });
    const exported = await call(w, anna, 'GET', '/v1/account/export');
    expect(exported.status).toBe(200);
    const body = exported.body as {
      athlete: {
        username: unknown;
        healthDataConsentedAt: unknown;
        healthDataConsentVersion: unknown;
      };
      recoveryEmails: { address: string }[];
    };
    expect(body.athlete.username).toBe('anna');
    expect(body.athlete.healthDataConsentedAt).toEqual(expect.any(Number));
    expect(body.athlete.healthDataConsentVersion).toBe(CURRENT_HEALTH_DATA_CONSENT_VERSION);
    expect(body.recoveryEmails.map((each) => each.address)).toEqual(['anna@example.org']);

    const device = anna.device;
    const erase = await device.statement(await w.nonceFor(device), {
      purpose: ERASE_ACCOUNT_PURPOSE,
      issuedAt: Math.floor(w.clock.ms / 1000),
    });
    const deleted = await call(w, anna, 'DELETE', '/v1/account', { statement: erase });
    expect(deleted.status, JSON.stringify(deleted.body)).toBe(204);
    expect(await w.freshRead((store) => store.findAthleteByUsername('anna'))).toBeUndefined();
    expect(
      await w.freshRead((store) => store.findRecoveryEmail('anna@example.org')),
    ).toBeUndefined();
  });
});

describe('the store holds a username to its rules (#3509, migration 0055)', () => {
  let harness: StoreHarness | undefined;
  afterEach(async () => {
    await harness?.destroy();
    harness = undefined;
  });

  it('refuses a registration whose name another holds, and writes no athlete for it', async () => {
    harness = await createStoreHarness();
    await harness.write((store) => store.registerAthlete(registrationFixture(ATHLETE_A)));
    const taken = { ...registrationFixture(ATHLETE_B), username: ATHLETE_A };
    await expect(harness.write((store) => store.registerAthlete(taken))).rejects.toBeInstanceOf(
      UsernameTakenError,
    );
    expect(await harness.read((store) => store.getAthlete(ATHLETE_B))).toBeUndefined();
  });

  it('sets a free name, refuses a held one, and answers a gone athlete not_found', async () => {
    harness = await createStoreHarness();
    await harness.write(async (store) => {
      await store.registerAthlete(registrationFixture(ATHLETE_A));
      await store.registerAthlete(registrationFixture(ATHLETE_B));
    });
    const bKey = deviceKeyFixture(ATHLETE_B).publicKey;
    expect(await harness.write((store) => store.setUsername(ATHLETE_B, ATHLETE_A, 9, bKey))).toBe(
      'taken',
    );
    expect(await harness.write((store) => store.setUsername(ATHLETE_B, 'bea', 9, bKey))).toBe(
      'set',
    );
    expect(await harness.read((store) => store.findAthleteByUsername('bea'))).toBe(ATHLETE_B);
    expect(await harness.read((store) => store.findAthleteByUsername(ATHLETE_B))).toBeUndefined();
    // #4149: the name already held changes nothing, and says so, so nobody is mailed of it.
    expect(await harness.write((store) => store.setUsername(ATHLETE_B, 'bea', 10, bKey))).toBe(
      'unchanged',
    );
    expect(await harness.write((store) => store.setUsername('nobody', 'zed', 9, bKey))).toBe(
      'not_found',
    );
  });

  it('refuses, in the schema itself, a name that is not folded or not of the alphabet', async () => {
    harness = await createStoreHarness();
    await harness.write((store) => store.registerAthlete(registrationFixture(ATHLETE_A)));
    // A name starting with - or _ too (#3918, migration 0057).
    for (const name of ['Upper', 'has space', 'ab', 'a'.repeat(31), '-abc', '_abc']) {
      await expect(
        harness.write((store) =>
          store.setUsername(ATHLETE_A, name, 9, deviceKeyFixture(ATHLETE_A).publicKey),
        ),
        name,
      ).rejects.toThrow();
    }
    // #3931: the entry is written in the same transaction, so a refused name logs nothing.
    const logged = await harness.read((store) => store.listAccountChanges(ATHLETE_A));
    expect(logged.filter((entry) => entry.kind === 'username_set')).toEqual([]);
  });
});
