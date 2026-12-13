// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Recovery mail, hardened (#3743), end to end through the real listener and
 * `POST /v1/sealed`, every write read back through a FRESH store:
 *
 * - `POST /v1/auth/recover/email` answers before any mail is sent, the same
 *   way for a rider's address and a stranger's; the lookup, the code and the
 *   send run in the identity's mail queue (`mail-queue.ts`);
 * - a failure in that queue is swallowed and logged without the address;
 * - a notice goes OUTSIDE the app, to every established recovery address,
 *   when a key is added by recovery or the codes are replaced (NIST SP
 *   800-63B-4), saying what and when, with no code and no link — and since
 *   #4149 when the account's username is set or changed.
 */

import { afterEach, describe, expect, it } from 'vitest';

import { RECOVER_PURPOSE } from '@onyourleft/domain';

import { codeOf, sealedCall } from '../sealed/sealed-testing.ts';
import {
  OWED_NOTICE_MAX_AGE_SECONDS,
  RECOVERY_ADDRESS_HOLD_SECONDS,
  type RecoveryMailer,
} from './identity.ts';
import { MAIL_QUEUE_LIMIT } from './mail-queue.ts';
import { mailMoment, type RecoveryMailText } from './recovery-mail.ts';
import {
  startIdentityInstance,
  testDevice,
  type IdentityInstance,
  type TestDevice,
} from './identity-testing.ts';

let world: IdentityInstance | undefined;
afterEach(async () => {
  await world?.close();
  world = undefined;
});

async function start(
  options: Parameters<typeof startIdentityInstance>[0] = {},
): Promise<IdentityInstance> {
  world = await startIdentityInstance({ emailRecovery: true, ...options });
  return world;
}

interface Rider {
  readonly device: TestDevice;
  readonly token: string;
  readonly athleteId: string;
  readonly recoveryCodes: string[];
}

async function register(w: IdentityInstance): Promise<Rider> {
  const device = await testDevice();
  const signed = await w.signIn(device);
  expect(signed.status, JSON.stringify(signed.body)).toBe(200);
  return {
    device,
    token: signed.body.sessionToken as string,
    athleteId: signed.body.athleteId as string,
    recoveryCodes: signed.body.recoveryCodes as string[],
  };
}

/** `rider` gives and confirms `address`, reading the code from `codeFor`. */
async function bind(
  w: IdentityInstance,
  rider: Rider,
  address: string,
  codeFor: () => string | undefined = () => w.confirmations.at(-1)?.token,
): Promise<void> {
  const given = await w.call('POST', '/v1/auth/recovery-email', {
    token: rider.token,
    body: { address },
  });
  expect(given.status, JSON.stringify(given.body)).toBe(204);
  const confirmed = await w.call('POST', '/v1/auth/recovery-email/confirm', {
    token: rider.token,
    body: { token: codeFor() },
  });
  expect(confirmed.status, JSON.stringify(confirmed.body)).toBe(204);
}

/** `recover` on a NEW device, with a code or a mailed token. */
async function recover(
  w: IdentityInstance,
  proof: { recoveryCode?: string; emailToken?: string },
  options: { reset?: boolean; revokeOtherKeys?: boolean } = {},
): Promise<{ status: number; body: unknown }> {
  const device = await testDevice();
  const statement = await device.statement(await w.nonceFor(device), {
    purpose: RECOVER_PURPOSE,
    issuedAt: Math.floor(w.clock.ms / 1000),
  });
  return w.call('POST', '/v1/auth/recover', { body: { ...statement, ...proof, ...options } });
}

const HOLD_MS = (RECOVERY_ADDRESS_HOLD_SECONDS + 1) * 1000;

/** A notice says what and when, and holds nothing to follow or to type. */
function expectNoCodeAndNoLink(mail: RecoveryMailText, secrets: readonly string[]): void {
  expect(mail.text).not.toMatch(/https?:|www\.|:\/\//i);
  expect(mail.text).not.toMatch(/code: /i);
  for (const secret of secrets) expect(mail.text).not.toContain(secret);
}

describe('POST /v1/auth/recover/email answers before any mail is sent (#3743)', () => {
  it('answers a rider’s address and a stranger’s identically while the mail server has not answered at all', async () => {
    let release = (): void => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const confirmations: string[] = [];
    const sent: { address: string; token: string }[] = [];
    const mailer: RecoveryMailer = {
      confirm: (_address, token) => {
        confirmations.push(token);
        return Promise.resolve();
      },
      // A mail server that does not answer until the test lets it.
      send: async (address, token) => {
        await gate;
        sent.push({ address, token });
      },
      notice: () => Promise.resolve(),
    };
    const w = await start({ emailRecovery: () => mailer });
    const anna = await register(w);
    await bind(w, anna, 'anna@example.org', () => confirmations.at(-1));
    w.clock.ms += HOLD_MS;

    const ask = async (address: string) => {
      const response = await w.request('POST', '/v1/auth/recover/email', { body: { address } });
      return {
        status: response.status,
        type: response.headers.get('content-type'),
        body: await response.text(),
      };
    };
    const known = await ask('anna@example.org');
    const unknown = await ask('nobody@example.org');
    // Both answered while the send is still waiting on the server.
    expect(sent).toEqual([]);
    expect(known).toEqual(unknown);
    expect(known.status).toBe(204);
    expect(await w.freshRead((store) => store.listEmailRecoveryTokens(anna.athleteId))).toEqual([]);

    // The server answers: the mail goes, and only then is its code stored.
    release();
    await w.identity.mailSettled();
    expect(sent.map((each) => each.address)).toEqual(['anna@example.org']);
    expect(
      await w.freshRead((store) => store.listEmailRecoveryTokens(anna.athleteId)),
    ).toHaveLength(1);
  });

  it('a failure in the queue is swallowed and logged by its name alone: no address, and the answer is the same', async () => {
    const lines: string[] = [];
    const w = await start({
      log: (line) => lines.push(line),
      storeSeenBy: (store) => ({
        ...store,
        putEmailRecoveryToken: () => Promise.reject(new Error('disk full at anna@example.org')),
      }),
    });
    const anna = await register(w);
    await bind(w, anna, 'anna@example.org');
    w.clock.ms += HOLD_MS;
    const known = await w.call('POST', '/v1/auth/recover/email', {
      body: { address: 'anna@example.org' },
    });
    const unknown = await w.call('POST', '/v1/auth/recover/email', {
      body: { address: 'nobody@example.org' },
    });
    expect(known).toEqual(unknown);
    expect(w.mail.map((each) => each.address)).toEqual(['anna@example.org']);
    expect(lines.map((line) => JSON.parse(line) as unknown)).toEqual([
      { event: 'unhandled', route: null, error: 'Error' },
    ]);
    expect(`${lines.join('\n')}\n${w.instance.lines.join('\n')}`).not.toContain('anna@');
  });
});

describe('a notice outside the app on recovery (#3743, NIST SP 800-63B-4)', () => {
  it('a key added by a recovery code: every ESTABLISHED address is told what and when, and a held one is not', async () => {
    const w = await start();
    const anna = await register(w);
    await bind(w, anna, 'anna@example.org');
    // Another rider's address, established too, hears nothing of Anna's account.
    const bob = await register(w);
    await bind(w, bob, 'bob@example.org');
    w.clock.ms += HOLD_MS;
    // A second address, still inside its week's hold: it recovers nothing, and is not told.
    await bind(w, anna, 'anna@elsewhere.example.org');
    w.clock.ms += 60_000;
    const before = w.notices.length;

    const recovered = await recover(w, { recoveryCode: anna.recoveryCodes[0] });
    expect(recovered.body).toEqual({ athleteId: anna.athleteId });
    const at = Math.floor(w.clock.ms / 1000);
    const notices = w.notices.slice(before);
    expect(notices.map((each) => each.address)).toEqual(['anna@example.org']);
    const [notice] = notices;
    expect(notice!.subject).toBe('Your On Your Left account was recovered');
    expect(notice!.text).toContain('a new device was added to the account, by recovery');
    expect(notice!.text).toContain(`On ${mailMoment(at)}:`);
    expect(notice!.text).not.toContain('signed out');
    expect(notice!.text).not.toContain('codes were replaced');
    expectNoCodeAndNoLink(notice!, [anna.recoveryCodes[0]!, anna.token]);
  });

  it('a recovery by mailed code that signs out every other key and resets: told at the addresses the reset cleared', async () => {
    const w = await start();
    const anna = await register(w);
    await bind(w, anna, 'anna@example.org');
    w.clock.ms += HOLD_MS;
    await w.call('POST', '/v1/auth/recover/email', { body: { address: 'anna@example.org' } });
    const emailToken = w.mail.at(-1)!.token;

    const recovered = await recover(w, { emailToken }, { reset: true, revokeOtherKeys: true });
    expect(recovered.status, JSON.stringify(recovered.body)).toBe(200);
    // The reset cleared the address…
    expect(await w.freshRead((store) => store.listRecoveryEmails(anna.athleteId))).toEqual([]);
    // …and it was told, once, of all three.
    expect(w.notices.map((each) => each.address)).toEqual(['anna@example.org']);
    const [notice] = w.notices;
    expect(notice!.text).toContain('a new device was added to the account, by recovery');
    expect(notice!.text).toContain('every other device was signed out of the account');
    expect(notice!.text).toContain('the account’s recovery codes were replaced');
    const fresh = (recovered.body as { recoveryCodes: string[] }).recoveryCodes;
    expectNoCodeAndNoLink(notice!, [emailToken, ...fresh]);
  });

  it('the full reset: told at every established address, which it clears, with no code', async () => {
    const w = await start();
    const anna = await register(w);
    await bind(w, anna, 'anna@example.org');
    w.clock.ms += HOLD_MS;
    // A second address, bound after the first is established, is still inside
    // its week's hold: the reset clears it, and does not tell it.
    await bind(w, anna, 'anna@elsewhere.example.org');
    w.clock.ms += 60_000;
    const reset = await w.call('POST', '/v1/auth/recovery/reset', {
      token: anna.token,
      body: { recoveryCode: anna.recoveryCodes[1] },
    });
    expect(reset.status, JSON.stringify(reset.body)).toBe(200);
    expect(w.notices.map((each) => each.address)).toEqual(['anna@example.org']);
    const [notice] = w.notices;
    expect(notice!.subject).toBe('Your On Your Left recovery codes were replaced');
    expect(notice!.text).toContain('the account’s recovery codes were replaced');
    expect(notice!.text).not.toContain('added to the account');
    const fresh = (reset.body as { recoveryCodes: string[] }).recoveryCodes;
    expectNoCodeAndNoLink(notice!, [anna.recoveryCodes[1]!, ...fresh]);
  });

  it('a notice the mailer failed to send is swallowed: the recovery answers 200, no line names it, and nothing is owed', async () => {
    const lines: string[] = [];
    const confirmations: string[] = [];
    let noticesTried = 0;
    const mailer: RecoveryMailer = {
      confirm: (_address, token) => {
        confirmations.push(token);
        return Promise.resolve();
      },
      send: () => Promise.resolve(),
      // A transport that fails, not the day's budget: the mailer has logged
      // it itself, so the identity adds nothing and keeps nothing.
      notice: () => {
        noticesTried += 1;
        return Promise.reject(new Error('connection lost to anna@example.org'));
      },
    };
    const w = await start({ emailRecovery: () => mailer, log: (line) => lines.push(line) });
    const anna = await register(w);
    await bind(w, anna, 'anna@example.org', () => confirmations.at(-1));
    w.clock.ms += HOLD_MS;
    const recovered = await recover(w, { recoveryCode: anna.recoveryCodes[0] });
    expect(recovered.status).toBe(200);
    expect(recovered.body).toEqual({ athleteId: anna.athleteId });
    await w.identity.mailSettled();
    expect(noticesTried).toBe(1);
    expect(lines).toEqual([]);
    expect(await w.freshRead((store) => store.listOwedRecoveryNotices(10))).toEqual([]);
    expect(w.instance.lines.join('\n')).not.toContain('anna@');
  });

  it('a refused recovery or reset tells nobody', async () => {
    const w = await start();
    const anna = await register(w);
    await bind(w, anna, 'anna@example.org');
    w.clock.ms += HOLD_MS;
    expect((await recover(w, { recoveryCode: 'zzzz-zzzz-zzzz-zzzz' })).status).toBe(401);
    const refused = await w.call('POST', '/v1/auth/recovery/reset', {
      token: anna.token,
      body: { recoveryCode: 'zzzz-zzzz-zzzz-zzzz' },
    });
    expect(refused.status).toBe(401);
    expect(w.notices).toEqual([]);
  });
});

describe('a notice outside the app when the username is set or changed (#4149)', () => {
  /** `rider` sets their username, sealed, as the app does. */
  const setName = async (w: IdentityInstance, rider: Rider, username: string) => {
    const answer = await sealedCall(w, {
      method: 'POST',
      path: '/v1/auth/username',
      token: rider.token,
      signer: rider.device.signingKey,
      body: { username },
    });
    await w.identity.mailSettled();
    return answer;
  };

  it('every ESTABLISHED address is told what and when, without the name; a held one, another rider’s, the same name again and a taken one are not', async () => {
    const w = await start({ usernames: 'on' });
    const anna = await register(w);
    await bind(w, anna, 'anna@example.org');
    const bob = await register(w);
    await bind(w, bob, 'bob@example.org');
    w.clock.ms += HOLD_MS;
    // Still inside its week's hold: it recovers nothing, and is not told.
    await bind(w, anna, 'anna@elsewhere.example.org');
    w.clock.ms += 60_000;
    expect((await setName(w, bob, 'bobby')).reply?.status).toBe(200);
    const before = w.notices.length;

    expect((await setName(w, anna, 'anna_r')).reply?.status).toBe(200);
    const at = Math.floor(w.clock.ms / 1000);
    const notices = w.notices.slice(before);
    expect(notices.map((each) => each.address)).toEqual(['anna@example.org']);
    const [notice] = notices;
    expect(notice!.subject).toBe('Your On Your Left username was set or changed');
    expect(notice!.text).toContain(
      'the account’s username, a name it can be signed in with, was set or changed',
    );
    expect(notice!.text).toContain(`On ${mailMoment(at)}:`);
    expect(notice!.text).not.toContain('anna_r');
    expect(notice!.text).not.toContain('added to the account');
    expect(notice!.text).not.toContain('codes were replaced');
    expectNoCodeAndNoLink(notice!, [anna.token, ...anna.recoveryCodes]);

    // A change is told again; the same name, or one another rider holds, changes nothing and tells nobody.
    expect((await setName(w, anna, 'anna')).reply?.status).toBe(200);
    expect(w.notices.slice(before)).toHaveLength(2);
    expect((await setName(w, anna, 'anna')).reply?.status).toBe(200);
    expect(codeOf(await setName(w, anna, 'bobby'))).toBe('username_taken');
    expect(w.notices.slice(before)).toHaveLength(2);
  });

  it('a rider switching names mails at most three notices a day, and the next day tells again', async () => {
    const w = await start({ usernames: 'on' });
    const anna = await register(w);
    await bind(w, anna, 'anna@example.org');
    w.clock.ms += HOLD_MS;
    const before = w.notices.length;
    for (const name of ['anna_a', 'anna_b', 'anna_c', 'anna_d', 'anna_e']) {
      expect((await setName(w, anna, name)).reply?.status).toBe(200);
      w.clock.ms += 60_000;
    }
    expect(w.notices.slice(before)).toHaveLength(3);
    w.clock.ms += 24 * 60 * 60_000;
    expect((await setName(w, anna, 'anna_f')).reply?.status).toBe(200);
    expect(w.notices.slice(before)).toHaveLength(4);
  });

  it('the cap is per athlete: one rider at the cap leaves another rider’s rename told (the Fable review of #4252)', async () => {
    const w = await start({ usernames: 'on' });
    const anna = await register(w);
    await bind(w, anna, 'anna@example.org');
    const bob = await register(w);
    await bind(w, bob, 'bob@example.org');
    w.clock.ms += HOLD_MS;
    const before = w.notices.length;
    for (const name of ['anna_a', 'anna_b', 'anna_c', 'anna_d']) {
      expect((await setName(w, anna, name)).reply?.status).toBe(200);
      w.clock.ms += 60_000;
    }
    expect(w.notices.slice(before).map((each) => each.address)).toEqual([
      'anna@example.org',
      'anna@example.org',
      'anna@example.org',
    ]);
    // The same day, after Anna's fourth rename was not mailed: Bob's still is.
    expect((await setName(w, bob, 'bobby')).reply?.status).toBe(200);
    expect(w.notices.slice(before).map((each) => each.address)).toEqual([
      'anna@example.org',
      'anna@example.org',
      'anna@example.org',
      'bob@example.org',
    ]);
  });

  it('a rename notice, sent now or owed, goes at the recovery codes’ share; a notice of a recovery, alone or merged with one, at the whole budget (the Fable review of #4252)', async () => {
    const confirmations: string[] = [];
    const shares: { text: string; share: string | undefined }[] = [];
    const mailer: RecoveryMailer = {
      confirm: (_address, token) => {
        confirmations.push(token);
        return Promise.resolve();
      },
      send: () => Promise.resolve(),
      notice: (_address, mail, share) => {
        shares.push({ text: mail.text, share });
        return Promise.resolve();
      },
    };
    const w = await start({ usernames: 'on', emailRecovery: () => mailer });
    const anna = await register(w);
    await bind(w, anna, 'anna@example.org', () => confirmations.at(-1));
    w.clock.ms += HOLD_MS;

    expect((await setName(w, anna, 'anna_r')).reply?.status).toBe(200);
    expect(shares.map((each) => each.share)).toEqual(['recovery']);
    expect(shares[0]!.text).toContain('was set or changed');

    expect((await recover(w, { recoveryCode: anna.recoveryCodes[0] })).status).toBe(200);
    await w.identity.mailSettled();
    expect(shares.map((each) => each.share)).toEqual(['recovery', 'notice']);

    const at = Math.floor(w.clock.ms / 1000);
    await w.freshRead(async (store) => {
      await store.oweRecoveryNotice({
        athleteId: anna.athleteId,
        address: 'anna@example.org',
        changes: ['username_set'],
        at,
      });
      await store.oweRecoveryNotice({
        athleteId: anna.athleteId,
        address: 'anna@elsewhere.example.org',
        changes: ['username_set'],
        at,
      });
      await store.oweRecoveryNotice({
        athleteId: anna.athleteId,
        address: 'anna@elsewhere.example.org',
        changes: ['key_added'],
        at,
      });
    });
    w.identity.sendOwedNotices();
    await w.identity.mailSettled();
    const owed = shares.slice(2);
    expect(owed).toHaveLength(2);
    // The username alone stays out of the tenth; merged with a recovery, it may use it.
    expect(owed.find((each) => !each.text.includes('added to the account'))?.share).toBe(
      'recovery',
    );
    expect(owed.find((each) => each.text.includes('added to the account'))?.share).toBe('notice');
  });

  it('a notice owed for a username is sent later with its line', async () => {
    const w = await start({ usernames: 'on' });
    const anna = await register(w);
    const at = Math.floor(w.clock.ms / 1000);
    await w.freshRead((store) =>
      store.oweRecoveryNotice({
        athleteId: anna.athleteId,
        address: 'anna@example.org',
        changes: ['username_set'],
        at,
      }),
    );
    w.identity.sendOwedNotices();
    await w.identity.mailSettled();
    expect(w.notices.map((each) => each.address)).toEqual(['anna@example.org']);
    expect(w.notices[0]!.text).toContain('was set or changed');
    expect(await w.freshRead((store) => store.listOwedRecoveryNotices(10))).toEqual([]);
  });
});

describe('owed notices age out, and a full mail queue is counted (#3781)', () => {
  /** A notice owed to `address` of `athleteId`, written as the identity writes one. */
  const owe = (w: IdentityInstance, athleteId: string, address: string, at: number) =>
    w.freshRead((store) =>
      store.oweRecoveryNotice({ athleteId, address, changes: ['key_added'], at }),
    );
  const owedAddresses = async (w: IdentityInstance) =>
    (await w.freshRead((store) => store.listOwedRecoveryNotices(10))).map((each) => each.address);

  it('with SMTP off, a notice owed past the age limit is deleted unsent, and one at the limit stays', async () => {
    const w = await start({ emailRecovery: false });
    expect(w.identity.emailRecoveryEnabled).toBe(false);
    const anna = await register(w);
    const now = Math.floor(w.clock.ms / 1000);
    await owe(w, anna.athleteId, 'old@example.org', now - OWED_NOTICE_MAX_AGE_SECONDS - 1);
    await owe(w, anna.athleteId, 'due@example.org', now - OWED_NOTICE_MAX_AGE_SECONDS);
    await owe(w, anna.athleteId, 'new@example.org', now);
    w.identity.sendOwedNotices();
    await w.identity.mailSettled();
    expect(await owedAddresses(w)).toEqual(['due@example.org', 'new@example.org']);
    // A second later the one at the limit is past it.
    w.clock.ms += 1000;
    w.identity.sendOwedNotices();
    await w.identity.mailSettled();
    expect(await owedAddresses(w)).toEqual(['new@example.org']);
    expect(w.notices).toEqual([]);
  });

  it('a change that joins a row nearly a week old restarts its age, so it is not deleted unsent a day later (the Fable review of #3796)', async () => {
    const w = await start({ emailRecovery: false });
    const anna = await register(w);
    const now = Math.floor(w.clock.ms / 1000);
    // Owed for six days, an hour short of the limit.
    await owe(w, anna.athleteId, 'anna@example.org', now - OWED_NOTICE_MAX_AGE_SECONDS + 3600);
    // Recovered again: the new change joins the old row.
    await w.freshRead((store) =>
      store.oweRecoveryNotice({
        athleteId: anna.athleteId,
        address: 'anna@example.org',
        changes: ['codes_replaced'],
        at: now,
      }),
    );
    // A day later the old change alone would be past the limit; the row is not.
    w.clock.ms += 24 * 60 * 60 * 1000;
    w.identity.sendOwedNotices();
    await w.identity.mailSettled();
    expect(await w.freshRead((store) => store.listOwedRecoveryNotices(10))).toEqual([
      {
        athleteId: anna.athleteId,
        address: 'anna@example.org',
        changes: ['key_added', 'codes_replaced'],
        at: now,
      },
    ]);
  });

  it('a task the full queue drops is counted once, and none that it ran', async () => {
    let release = (): void => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let noticesTried = 0;
    const mailer: RecoveryMailer = {
      confirm: () => Promise.resolve(),
      send: () => Promise.resolve(),
      // A mail server that does not answer until the test lets it.
      notice: async () => {
        noticesTried += 1;
        await gate;
      },
    };
    let dropped = 0;
    const w = await start({
      emailRecovery: () => mailer,
      onMailDropped: () => {
        dropped += 1;
      },
    });
    const anna = await register(w);
    await owe(w, anna.athleteId, 'anna@example.org', Math.floor(w.clock.ms / 1000));
    // The first try waits on the server; the queue holds the limit, and one more is dropped.
    for (let n = 0; n <= MAIL_QUEUE_LIMIT; n += 1) w.identity.sendOwedNotices();
    expect(dropped).toBe(1);
    release();
    await w.identity.mailSettled();
    expect(noticesTried).toBe(1);
    expect(dropped).toBe(1);
  });
});
