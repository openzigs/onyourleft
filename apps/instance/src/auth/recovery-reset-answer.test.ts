// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **A full reset whose answer never arrived** — #3753, from #3747's security
 * review. The instance applies `recover` with the reset, and the answer is
 * lost on the way: the device was added, the old codes are void, and the ten
 * new ones were shown to nobody. Before #3753 the retry answered `key_in_use`.
 *
 * Now the SAME device, sending the SAME secret with the reset again, within
 * `RESET_ANSWER_WINDOW_SECONDS` and before it has signed in, has the codes
 * replaced once more and answered: a recovery code, or (#3795) the mailed
 * token that made the reset, matched by the key it added (migration 0054),
 * never by the second it was spent. Each other way of asking is still
 * `key_in_use`, and changes nothing: a mailed token the reset voided (it was
 * voided in the same second), any other token, a key alone (ADR 0047 D-8),
 * after the device signed in, after the window, without the reset, after a recovery
 * that made no reset, after another key acted on the account, from a revoked
 * key, with a code spent at another second, and a retry that also asks to
 * revoke the other keys (it replaces the codes and nothing else).
 *
 * End to end through the real listener and `POST /v1/sealed`; what the store
 * holds is read back through a FRESH store.
 */

import { afterEach, describe, expect, it } from 'vitest';

import { LINK_PURPOSE, RECOVER_PURPOSE } from '@onyourleft/domain';

import { openDatabase } from '../store/node-sqlite.ts';
import { RECOVERY_ADDRESS_HOLD_SECONDS, RESET_ANSWER_WINDOW_SECONDS } from './identity.ts';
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

async function start(): Promise<IdentityInstance> {
  world = await startIdentityInstance({ emailRecovery: true });
  return world;
}

interface Answer {
  readonly status: number;
  readonly body: unknown;
}

const codeIn = (answer: Answer): unknown =>
  (answer.body as { error?: { code?: unknown } } | null)?.error?.code;

const codesIn = (answer: Answer): readonly string[] =>
  (answer.body as { recoveryCodes?: readonly string[] } | null)?.recoveryCodes ?? [];

/** A rider registered on their first phone: its signed-in session and the ten codes shown. */
async function registered(w: IdentityInstance) {
  const phone = await testDevice();
  const signed = await w.signIn(phone);
  expect(signed.status, JSON.stringify(signed.body)).toBe(200);
  return {
    phone,
    token: signed.body.sessionToken as string,
    athleteId: signed.body.athleteId as string,
    codes: signed.body.recoveryCodes as string[],
  };
}

/** `recover` sent by `device`, signed by the key it adds. */
async function recover(
  w: IdentityInstance,
  device: TestDevice,
  proof: { recoveryCode?: string; emailToken?: string },
  options: { reset?: boolean; revokeOtherKeys?: boolean } = {},
): Promise<Answer> {
  const statement = await device.statement(await w.nonceFor(device), {
    purpose: RECOVER_PURPOSE,
    issuedAt: Math.floor(w.clock.ms / 1000),
  });
  return w.call('POST', '/v1/auth/recover', { body: { ...statement, ...proof, ...options } });
}

/** The rider's codes as the store holds them, read through a fresh store. */
const storedCodes = (w: IdentityInstance, athleteId: string) =>
  w.freshRead((store) => store.listRecoveryCodes(athleteId));

/**
 * One statement written straight into the file: for the guards no request can
 * reach on its own today, because the log check also shuts them.
 */
function rewrite(w: IdentityInstance, statement: string, ...values: readonly string[]): void {
  const database = openDatabase(w.path);
  try {
    database.prepare(statement).run(...values);
  } finally {
    database.close();
  }
}

/** `rider` binds `rider@example.org`, past its hold, and asks for `count` recovery mails: their tokens. */
async function mailedTokens(
  w: IdentityInstance,
  rider: { readonly token: string },
  count = 1,
): Promise<string[]> {
  const given = await w.call('POST', '/v1/auth/recovery-email', {
    token: rider.token,
    body: { address: 'rider@example.org' },
  });
  expect(given.status, JSON.stringify(given.body)).toBe(204);
  const confirmed = await w.call('POST', '/v1/auth/recovery-email/confirm', {
    token: rider.token,
    body: { token: w.confirmations.at(-1)?.token },
  });
  expect(confirmed.status, JSON.stringify(confirmed.body)).toBe(204);
  w.clock.ms += (RECOVERY_ADDRESS_HOLD_SECONDS + 86_400) * 1000;
  const tokens: string[] = [];
  for (let n = 0; n < count; n += 1) {
    const asked = await w.call('POST', '/v1/auth/recover/email', {
      body: { address: 'rider@example.org' },
    });
    expect(asked.status).toBe(204);
    await w.identity.mailSettled();
    const emailToken = w.mail.at(-1)?.token ?? '';
    expect(emailToken).not.toBe('');
    tokens.push(emailToken);
  }
  return tokens;
}

/**
 * #3795: the rider lost every device, was mailed `count` tokens, and recovered
 * on `newPhone` with the reset using the LAST of them; the answer was lost.
 * The reset voided the others in the same second.
 */
async function lostTokenReset(w: IdentityInstance, count = 1) {
  const rider = await registered(w);
  const tokens = await mailedTokens(w, rider, count);
  const emailToken = tokens.at(-1)!;
  const newPhone = await testDevice();
  const lost = await recover(w, newPhone, { emailToken }, { reset: true });
  expect(lost.status, JSON.stringify(lost.body)).toBe(200);
  return { ...rider, newPhone, emailToken, voided: tokens.slice(0, -1), unseen: codesIn(lost) };
}

/** The rider lost every device and recovered on `newPhone` with the reset; the answer was lost. */
async function lostReset(w: IdentityInstance) {
  const rider = await registered(w);
  const newPhone = await testDevice();
  const lost = await recover(w, newPhone, { recoveryCode: rider.codes[0] }, { reset: true });
  expect(lost.status, JSON.stringify(lost.body)).toBe(200);
  return { ...rider, newPhone, unseen: codesIn(lost) };
}

describe('a reset asked again after its answer was lost (#3753)', () => {
  it('answers ten new codes to the same device and the same code: the unseen ones stop working, the new ones recover', async () => {
    const w = await start();
    const { athleteId, codes, newPhone, unseen } = await lostReset(w);
    expect(unseen).toHaveLength(10);

    const again = await recover(w, newPhone, { recoveryCode: codes[0] }, { reset: true });
    expect(again.status, JSON.stringify(again.body)).toBe(200);
    expect((again.body as { athleteId?: unknown }).athleteId).toBe(athleteId);
    const shown = codesIn(again);
    expect(shown).toHaveLength(10);
    expect(shown.some((code) => unseen.includes(code) || codes.includes(code))).toBe(false);

    // Read back: one key added, not two, and ten unspent codes in force.
    const keys = await w.freshRead((store) => store.listDeviceKeys(athleteId));
    expect(keys).toHaveLength(2);
    const held = await storedCodes(w, athleteId);
    expect(held.filter((code) => code.usedAt === null)).toHaveLength(10);

    // The codes nobody saw recover nothing; the ones shown do, as the same athlete.
    expect(codeIn(await recover(w, await testDevice(), { recoveryCode: unseen[0] }))).toBe(
      'code_unknown',
    );
    const another = await recover(w, await testDevice(), { recoveryCode: shown[0] });
    expect(another.status, JSON.stringify(another.body)).toBe(200);
    expect((another.body as { athleteId?: unknown }).athleteId).toBe(athleteId);
    // The code that made the reset stays spent.
    expect(codeIn(await recover(w, await testDevice(), { recoveryCode: codes[0] }))).toBe(
      'code_used',
    );
  });

  it('answers again while the device still has not signed in, and the device then signs in as the rider', async () => {
    const w = await start();
    const { athleteId, codes, newPhone } = await lostReset(w);
    expect((await recover(w, newPhone, { recoveryCode: codes[0] }, { reset: true })).status).toBe(
      200,
    );
    const third = await recover(w, newPhone, { recoveryCode: codes[0] }, { reset: true });
    expect(third.status, JSON.stringify(third.body)).toBe(200);
    const signed = await w.signIn(newPhone);
    expect(signed.status).toBe(200);
    expect(signed.body.athleteId).toBe(athleteId);
  });
});

describe('a reset made with a mailed token, asked again after its answer was lost (#3795)', () => {
  it('answers ten new codes to the same device and the same token: the unseen ones stop working, the new ones recover', async () => {
    const w = await start();
    const { athleteId, emailToken, newPhone, unseen } = await lostTokenReset(w);
    expect(unseen).toHaveLength(10);

    const again = await recover(w, newPhone, { emailToken }, { reset: true });
    expect(again.status, JSON.stringify(again.body)).toBe(200);
    expect((again.body as { athleteId?: unknown }).athleteId).toBe(athleteId);
    const shown = codesIn(again);
    expect(shown).toHaveLength(10);
    expect(shown.some((code) => unseen.includes(code))).toBe(false);

    // Read back: one key added, not two, and ten unspent codes in force.
    expect(await w.freshRead((store) => store.listDeviceKeys(athleteId))).toHaveLength(2);
    const held = await storedCodes(w, athleteId);
    expect(held.filter((code) => code.usedAt === null)).toHaveLength(10);

    // The codes nobody saw recover nothing; the ones shown do, as the same athlete.
    expect(codeIn(await recover(w, await testDevice(), { recoveryCode: unseen[0] }))).toBe(
      'code_unknown',
    );
    const another = await recover(w, await testDevice(), { recoveryCode: shown[0] });
    expect(another.status, JSON.stringify(another.body)).toBe(200);
    expect((another.body as { athleteId?: unknown }).athleteId).toBe(athleteId);
    // The token stays spent: from any other device it adds nothing.
    expect((await recover(w, await testDevice(), { emailToken })).status).not.toBe(200);
  });

  it('answers again while the device still has not signed in, and the device then signs in as the rider', async () => {
    const w = await start();
    const { athleteId, emailToken, newPhone } = await lostTokenReset(w);
    expect((await recover(w, newPhone, { emailToken }, { reset: true })).status).toBe(200);
    const third = await recover(w, newPhone, { emailToken }, { reset: true });
    expect(third.status, JSON.stringify(third.body)).toBe(200);
    const signed = await w.signIn(newPhone);
    expect(signed.status).toBe(200);
    expect(signed.body.athleteId).toBe(athleteId);
  });

  it('just inside the window, it still answers', async () => {
    const w = await start();
    const { emailToken, newPhone } = await lostTokenReset(w);
    w.clock.ms += RESET_ANSWER_WINDOW_SECONDS * 1000;
    expect((await recover(w, newPhone, { emailToken }, { reset: true })).status).toBe(200);
  });

  it('erasing the athlete erases the token and the key it names', async () => {
    const w = await start();
    const { athleteId, newPhone } = await lostTokenReset(w);
    const held = () => {
      const database = openDatabase(w.path);
      try {
        return database
          .prepare('SELECT count(*) AS n FROM email_recovery_token WHERE added_key = ?')
          .get(newPhone.publicKey) as { n: number };
      } finally {
        database.close();
      }
    };
    expect(held().n).toBe(1);
    await w.freshRead((store) => store.eraseAthlete(athleteId));
    expect(held().n).toBe(0);
  });
});

describe('every other way of asking again is key_in_use, and changes nothing (#3753)', () => {
  /** `ask` is refused key_in_use, and the codes the store holds are as they were. */
  async function refusedUnchanged(
    w: IdentityInstance,
    athleteId: string,
    ask: () => Promise<Answer>,
  ): Promise<void> {
    const before = await storedCodes(w, athleteId);
    const answer = await ask();
    expect(answer.status, JSON.stringify(answer.body)).toBe(409);
    expect(codeIn(answer)).toBe('key_in_use');
    expect(await storedCodes(w, athleteId)).toEqual(before);
  }

  it('a key alone: no secret, a wrong one, or one of the unseen codes', async () => {
    const w = await start();
    const { athleteId, codes, newPhone, unseen } = await lostReset(w);
    await refusedUnchanged(w, athleteId, () =>
      recover(w, newPhone, { recoveryCode: 'abcd-efgh-jkmn-pqrs' }, { reset: true }),
    );
    await refusedUnchanged(w, athleteId, () =>
      recover(w, newPhone, { recoveryCode: unseen[0] }, { reset: true }),
    );
    await refusedUnchanged(w, athleteId, () =>
      recover(w, newPhone, { recoveryCode: codes[1] }, { reset: true }),
    );
  });

  it('a mailed token the reset voided, any other token, or a code: with a token-made reset (#3795)', async () => {
    const w = await start();
    const { athleteId, codes, newPhone, voided } = await lostTokenReset(w, 2);
    expect(voided).toHaveLength(1);
    // Voided in the very second the reset spent the other: only the key it added tells them apart.
    await refusedUnchanged(w, athleteId, () =>
      recover(w, newPhone, { emailToken: voided[0] }, { reset: true }),
    );
    await refusedUnchanged(w, athleteId, () =>
      recover(w, newPhone, { emailToken: 'abcd-efgh-jkmn-pqrs' }, { reset: true }),
    );
    // A key alone: one of the rider's codes from before is not the secret that added it.
    await refusedUnchanged(w, athleteId, () =>
      recover(w, newPhone, { recoveryCode: codes[0] }, { reset: true }),
    );
  });

  it('a token-made reset whose token no longer names the key it added (#3795)', async () => {
    const w = await start();
    const { athleteId, emailToken, newPhone } = await lostTokenReset(w);
    rewrite(
      w,
      'UPDATE email_recovery_token SET added_key = NULL WHERE athlete_id = ? AND added_key IS NOT NULL',
      athleteId,
    );
    await refusedUnchanged(w, athleteId, () =>
      recover(w, newPhone, { emailToken }, { reset: true }),
    );
  });

  it('a token-made reset whose token was spent at another second than the key was added (#3795)', async () => {
    const w = await start();
    const { athleteId, emailToken, newPhone } = await lostTokenReset(w);
    rewrite(
      w,
      'UPDATE email_recovery_token SET used_at = used_at - 1 WHERE athlete_id = ? AND added_key IS NOT NULL',
      athleteId,
    );
    await refusedUnchanged(w, athleteId, () =>
      recover(w, newPhone, { emailToken }, { reset: true }),
    );
  });

  it('a token-made reset, once the device has signed in (#3795)', async () => {
    const w = await start();
    const { athleteId, emailToken, newPhone } = await lostTokenReset(w);
    expect((await w.signIn(newPhone)).status).toBe(200);
    await refusedUnchanged(w, athleteId, () =>
      recover(w, newPhone, { emailToken }, { reset: true }),
    );
  });

  it('a token-made reset, once the window has passed (#3795)', async () => {
    const w = await start();
    const { athleteId, emailToken, newPhone } = await lostTokenReset(w);
    w.clock.ms += (RESET_ANSWER_WINDOW_SECONDS + 1) * 1000;
    await refusedUnchanged(w, athleteId, () =>
      recover(w, newPhone, { emailToken }, { reset: true }),
    );
  });

  it('a token-made reset, without the reset or asking to revoke the other keys too (#3795)', async () => {
    const w = await start();
    const { athleteId, emailToken, newPhone } = await lostTokenReset(w);
    await refusedUnchanged(w, athleteId, () => recover(w, newPhone, { emailToken }));
    await refusedUnchanged(w, athleteId, () =>
      recover(w, newPhone, { emailToken }, { reset: true, revokeOtherKeys: true }),
    );
  });

  it('a token-made reset, after another key acted on the account (#3795)', async () => {
    const w = await start();
    const { athleteId, emailToken, newPhone, token } = await lostTokenReset(w);
    const minted = await w.call('POST', '/v1/auth/link-codes', { token, body: {} });
    expect(minted.status, JSON.stringify(minted.body)).toBe(200);
    await refusedUnchanged(w, athleteId, () =>
      recover(w, newPhone, { emailToken }, { reset: true }),
    );
  });

  it('a token-made reset, from a key that has since been revoked (#3795)', async () => {
    const w = await start();
    const { athleteId, emailToken, newPhone } = await lostTokenReset(w);
    rewrite(
      w,
      'UPDATE device_key SET revoked_at = added_at WHERE public_key = ?',
      newPhone.publicKey,
    );
    await refusedUnchanged(w, athleteId, () =>
      recover(w, newPhone, { emailToken }, { reset: true }),
    );
  });

  it('a mailed token the reset voided: a code-made reset, then the new key with the voided token', async () => {
    const w = await start();
    const rider = await registered(w);
    const given = await w.call('POST', '/v1/auth/recovery-email', {
      token: rider.token,
      body: { address: 'rider@example.org' },
    });
    expect(given.status, JSON.stringify(given.body)).toBe(204);
    const confirmed = await w.call('POST', '/v1/auth/recovery-email/confirm', {
      token: rider.token,
      body: { token: w.confirmations.at(-1)?.token },
    });
    expect(confirmed.status, JSON.stringify(confirmed.body)).toBe(204);
    w.clock.ms += (RECOVERY_ADDRESS_HOLD_SECONDS + 86_400) * 1000;
    const asked = await w.call('POST', '/v1/auth/recover/email', {
      body: { address: 'rider@example.org' },
    });
    expect(asked.status).toBe(204);
    const emailToken = w.mail.at(-1)?.token ?? '';
    expect(emailToken).not.toBe('');

    // The reset is made with a CODE, while the mailed token is outstanding: the reset voids it.
    const newPhone = await testDevice();
    const lost = await recover(w, newPhone, { recoveryCode: rider.codes[0] }, { reset: true });
    expect(lost.status, JSON.stringify(lost.body)).toBe(200);
    await refusedUnchanged(w, rider.athleteId, () =>
      recover(w, newPhone, { emailToken }, { reset: true }),
    );
  });

  it('a retry that also asks to revoke the other keys: it revokes none, and is not answered as if it had', async () => {
    const w = await start();
    const { athleteId, codes, newPhone, phone, unseen } = await lostReset(w);
    await refusedUnchanged(w, athleteId, () =>
      recover(w, newPhone, { recoveryCode: codes[0] }, { reset: true, revokeOtherKeys: true }),
    );
    // Read back: both keys still live, and the first phone still signs in.
    const keys = await w.freshRead((store) => store.listDeviceKeys(athleteId));
    expect(keys.map((key) => key.revokedAt)).toEqual([null, null]);
    expect((await w.signIn(phone)).status).toBe(200);
    // The codes nobody saw are still the ones in force: the refusal replaced nothing.
    const stillUnseen = await recover(w, await testDevice(), { recoveryCode: unseen[0] });
    expect(stillUnseen.status, JSON.stringify(stillUnseen.body)).toBe(200);
  });

  it('from a key that has since been revoked', async () => {
    const w = await start();
    const { athleteId, codes, newPhone } = await lostReset(w);
    rewrite(
      w,
      'UPDATE device_key SET revoked_at = added_at WHERE public_key = ?',
      newPhone.publicKey,
    );
    await refusedUnchanged(w, athleteId, () =>
      recover(w, newPhone, { recoveryCode: codes[0] }, { reset: true }),
    );
  });

  it('with a code spent at another second than the key was added', async () => {
    const w = await start();
    const { athleteId, codes, newPhone } = await lostReset(w);
    rewrite(
      w,
      'UPDATE recovery_code SET used_at = used_at - 1 WHERE athlete_id = ? AND used_at IS NOT NULL',
      athleteId,
    );
    await refusedUnchanged(w, athleteId, () =>
      recover(w, newPhone, { recoveryCode: codes[0] }, { reset: true }),
    );
  });

  it('once the device has signed in: it had the answer', async () => {
    const w = await start();
    const { athleteId, codes, newPhone } = await lostReset(w);
    expect((await w.signIn(newPhone)).status).toBe(200);
    await refusedUnchanged(w, athleteId, () =>
      recover(w, newPhone, { recoveryCode: codes[0] }, { reset: true }),
    );
  });

  it('once the window has passed', async () => {
    const w = await start();
    const { athleteId, codes, newPhone } = await lostReset(w);
    w.clock.ms += (RESET_ANSWER_WINDOW_SECONDS + 1) * 1000;
    await refusedUnchanged(w, athleteId, () =>
      recover(w, newPhone, { recoveryCode: codes[0] }, { reset: true }),
    );
  });

  it('just inside the window, it still answers', async () => {
    const w = await start();
    const { codes, newPhone } = await lostReset(w);
    w.clock.ms += RESET_ANSWER_WINDOW_SECONDS * 1000;
    expect((await recover(w, newPhone, { recoveryCode: codes[0] }, { reset: true })).status).toBe(
      200,
    );
  });

  it('without the reset', async () => {
    const w = await start();
    const { athleteId, codes, newPhone } = await lostReset(w);
    await refusedUnchanged(w, athleteId, () => recover(w, newPhone, { recoveryCode: codes[0] }));
  });

  it('after a recovery that made no reset', async () => {
    const w = await start();
    const rider = await registered(w);
    const newPhone = await testDevice();
    expect((await recover(w, newPhone, { recoveryCode: rider.codes[0] })).status).toBe(200);
    await refusedUnchanged(w, rider.athleteId, () =>
      recover(w, newPhone, { recoveryCode: rider.codes[0] }, { reset: true }),
    );
  });

  it('after another key acted on the account since the reset', async () => {
    const w = await start();
    const { athleteId, codes, newPhone, token } = await lostReset(w);
    // The rider's first phone, still signed in, mints a link code: logged by another key.
    const minted = await w.call('POST', '/v1/auth/link-codes', { token, body: {} });
    expect(minted.status, JSON.stringify(minted.body)).toBe(200);
    await refusedUnchanged(w, athleteId, () =>
      recover(w, newPhone, { recoveryCode: codes[0] }, { reset: true }),
    );
  });

  it('for a key added by a link code, never by recover', async () => {
    const w = await start();
    const rider = await registered(w);
    const minted = await w.call('POST', '/v1/auth/link-codes', { token: rider.token, body: {} });
    const joining = await testDevice();
    const statement = await joining.statement(await w.nonceFor(joining), {
      purpose: LINK_PURPOSE,
      issuedAt: Math.floor(w.clock.ms / 1000),
    });
    const joined = await w.call('POST', '/v1/auth/link', {
      body: { ...statement, linkCode: (minted.body as { linkCode: string }).linkCode },
    });
    expect(joined.status, JSON.stringify(joined.body)).toBe(200);
    await refusedUnchanged(w, rider.athleteId, () =>
      recover(w, joining, { recoveryCode: rider.codes[0] }, { reset: true }),
    );
  });
});
