// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **The consent to health data, given after sign-up** (#3974, ADR 0105
 * D-4.5): an account made before its instance asked for the consent at
 * sign-up gives it through `POST /v1/auth/health-data-consent`, signed in.
 * Only `true`, only with a wording the instance knows (#3515). The route is
 * #3982's: a later listed wording supersedes the stored one, the same or an
 * older one is kept, and so is a stored one the instance does not list
 * (`health-data-reconsent.test.ts` holds those rules). Each case here is read
 * back through `GET /v1/auth/account`, the route the app reads.
 *
 * That giving it lifts the hosted hold is `sync/unconfirmed.test.ts`'s, through
 * the sync route the hold refuses.
 */

import { afterEach, describe, expect, it } from 'vitest';

import { CURRENT_HEALTH_DATA_CONSENT_VERSION } from './health-data-consent.ts';
import { startIdentityInstance, testDevice, type IdentityInstance } from './identity-testing.ts';

let world: IdentityInstance | undefined;
afterEach(async () => {
  await world?.close();
  world = undefined;
});

const PATH = '/v1/auth/health-data-consent';

interface Consent {
  readonly healthDataConsentedAt: unknown;
  readonly healthDataConsentVersion: unknown;
}

/** A rider who registered where the sign-up took no consent: no date, no wording. */
async function riderWithoutConsent(): Promise<{
  w: IdentityInstance;
  token: string;
  athleteId: string;
}> {
  const w = await startIdentityInstance({ usernames: 'off' });
  world = w;
  const signed = await w.signIn(await testDevice());
  expect(signed.status, JSON.stringify(signed.body)).toBe(200);
  return {
    w,
    token: signed.body.sessionToken as string,
    athleteId: signed.body.athleteId as string,
  };
}

async function accountOf(w: IdentityInstance, token: string): Promise<Consent> {
  const read = await w.call('GET', '/v1/auth/account', { token });
  expect(read.status).toBe(200);
  return read.body as Consent;
}

const codeOf = (body: unknown): unknown =>
  (body as { error?: { code?: unknown } } | null)?.error?.code;

describe('giving the consent to health data after sign-up (#3974)', () => {
  it('records the consent and its wording, which the account then reads back', async () => {
    const { w, token } = await riderWithoutConsent();
    expect(await accountOf(w, token)).toMatchObject({
      healthDataConsentedAt: null,
      healthDataConsentVersion: null,
    });

    w.clock.ms += 5_000;
    const consentedAt = Math.floor(w.clock.ms / 1000);
    const given = await w.call('POST', PATH, {
      token,
      body: {
        consentsToHealthData: true,
        healthDataConsentVersion: CURRENT_HEALTH_DATA_CONSENT_VERSION,
      },
    });
    expect(given.status, JSON.stringify(given.body)).toBe(200);
    const expected = {
      healthDataConsentedAt: consentedAt,
      healthDataConsentVersion: CURRENT_HEALTH_DATA_CONSENT_VERSION,
    };
    expect(given.body).toMatchObject(expected);
    expect(await accountOf(w, token)).toMatchObject(expected);
  });

  it('keeps the consent when the same wording is given again: its date does not move', async () => {
    const { w, token } = await riderWithoutConsent();
    const body = {
      consentsToHealthData: true,
      healthDataConsentVersion: CURRENT_HEALTH_DATA_CONSENT_VERSION,
    };
    const first = Math.floor(w.clock.ms / 1000);
    expect((await w.call('POST', PATH, { token, body })).status).toBe(200);
    w.clock.ms += 60_000;
    const again = await w.call('POST', PATH, { token, body });
    expect(again.status).toBe(200);
    expect(again.body).toMatchObject({ healthDataConsentedAt: first });
    expect(await accountOf(w, token)).toMatchObject({ healthDataConsentedAt: first });
  });

  it('keeps the consent given at sign-up when the same wording is given again later', async () => {
    const w = await startIdentityInstance({ usernames: 'off' });
    world = w;
    const signedUpAt = Math.floor(w.clock.ms / 1000);
    const signed = await w.signIn(await testDevice(), {
      consentsToHealthData: true,
      healthDataConsentVersion: CURRENT_HEALTH_DATA_CONSENT_VERSION,
    });
    const token = signed.body.sessionToken as string;
    w.clock.ms += 60_000;
    const later = await w.call('POST', PATH, {
      token,
      body: {
        consentsToHealthData: true,
        healthDataConsentVersion: CURRENT_HEALTH_DATA_CONSENT_VERSION,
      },
    });
    expect(later.status).toBe(200);
    expect(await accountOf(w, token)).toMatchObject({ healthDataConsentedAt: signedUpAt });
  });

  it('refuses anything but a consent in a wording the instance knows, and records nothing', async () => {
    const { w, token } = await riderWithoutConsent();
    const refusals: readonly (readonly [Record<string, unknown>, string])[] = [
      [
        {
          consentsToHealthData: false,
          healthDataConsentVersion: CURRENT_HEALTH_DATA_CONSENT_VERSION,
        },
        'consentsToHealthData',
      ],
      [
        { consentsToHealthData: true, healthDataConsentVersion: '1999-01-01' },
        'healthDataConsentVersion',
      ],
    ];
    for (const [body, field] of refusals) {
      const refused = await w.call('POST', PATH, { token, body });
      expect(refused.status, JSON.stringify(body)).toBe(400);
      expect(codeOf(refused.body)).toBe('validation_failed');
      expect(JSON.stringify(refused.body)).toContain(field);
    }
    // A consent that names no wording is not a consent either.
    const unnamed = await w.call('POST', PATH, { token, body: { consentsToHealthData: true } });
    expect(unnamed.status).toBe(400);
    expect(await accountOf(w, token)).toMatchObject({
      healthDataConsentedAt: null,
      healthDataConsentVersion: null,
    });
  });

  it('records nothing without a session', async () => {
    const { w, athleteId } = await riderWithoutConsent();
    const refused = await w.call('POST', PATH, {
      body: {
        consentsToHealthData: true,
        healthDataConsentVersion: CURRENT_HEALTH_DATA_CONSENT_VERSION,
      },
    });
    expect(refused.status).toBe(401);
    expect(
      (await w.freshRead((store) => store.accountDetails(athleteId))).healthDataConsentedAt,
    ).toBeNull();
  });
});
