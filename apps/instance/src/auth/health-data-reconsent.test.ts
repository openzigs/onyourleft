// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **A rider who already has an account agrees again to a later wording of the
 * health-data consent** (#3982, from finding 10 of the security review of
 * #3977): `POST /v1/auth/health-data-consent`, read back through the rider's
 * own account and their export.
 *
 * The instance knows one wording today, so this file gives it a second: the
 * list in `health-data-consent.ts` is replaced with the real one and
 * {@link LATER} after it, and the two functions that read the list read this
 * one. Everything else is the real instance, called through the sealed route
 * a client uses.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';

import { startIdentityInstance, testDevice, type IdentityInstance } from './identity-testing.ts';
import {
  ATHLETE_A,
  createStoreHarness,
  registrationFixture,
  type StoreHarness,
} from '../store/testing/index.ts';
import * as consentModule from './health-data-consent.ts';

const { LATER } = vi.hoisted(() => ({ LATER: '2099-01-01' }));

vi.mock('./health-data-consent.ts', async (importOriginal) => {
  const real = await importOriginal<typeof consentModule>();
  const versions = [...real.HEALTH_DATA_CONSENT_VERSIONS, LATER];
  return {
    ...real,
    HEALTH_DATA_CONSENT_VERSIONS: versions,
    CURRENT_HEALTH_DATA_CONSENT_VERSION: LATER,
    isKnownHealthDataConsentVersion: (version: unknown) =>
      typeof version === 'string' && versions.includes(version),
    supersedesHealthDataConsent: (version: string, stored: string | null) =>
      real.supersedesHealthDataConsent(version, stored, versions),
  };
});

/** The wording every rider here signed up under: the real list's first. */
const FIRST = '2026-12-08';

let world: IdentityInstance | undefined;
let harness: StoreHarness | undefined;
afterEach(async () => {
  await world?.close();
  world = undefined;
  await harness?.destroy();
  harness = undefined;
});

async function start(): Promise<IdentityInstance> {
  world = await startIdentityInstance({ emailRecovery: true, usernames: 'on' });
  return world;
}

interface Rider {
  readonly token: string;
  readonly athleteId: string;
}

async function signUp(w: IdentityInstance, extra: Record<string, unknown> = {}): Promise<Rider> {
  const signed = await w.signIn(await testDevice(), extra);
  expect(signed.status, JSON.stringify(signed.body)).toBe(200);
  return {
    token: signed.body.sessionToken as string,
    athleteId: signed.body.athleteId as string,
  };
}

const CONSENTED = { consentsToHealthData: true, healthDataConsentVersion: FIRST };

interface Consent {
  readonly healthDataConsentedAt: number | null;
  readonly healthDataConsentVersion: string | null;
}

async function agree(w: IdentityInstance, rider: Rider, body: unknown) {
  return w.call('POST', '/v1/auth/health-data-consent', { token: rider.token, body });
}

async function accountOf(w: IdentityInstance, rider: Rider): Promise<Consent> {
  const read = await w.call('GET', '/v1/auth/account', { token: rider.token });
  expect(read.status).toBe(200);
  const body = read.body as Consent;
  return {
    healthDataConsentedAt: body.healthDataConsentedAt,
    healthDataConsentVersion: body.healthDataConsentVersion,
  };
}

async function exportOf(w: IdentityInstance, rider: Rider) {
  const read = await w.call('GET', '/v1/account/export', { token: rider.token });
  expect(read.status).toBe(200);
  return read.body as {
    athlete: Consent;
    earlierHealthDataConsents: { version: unknown; consentedAt: unknown; supersededAt: unknown }[];
  };
}

const codeIn = (answer: { body: unknown }): unknown =>
  (answer.body as { error?: { code?: unknown } } | null)?.error?.code;
const fieldIn = (answer: { body: unknown }): unknown =>
  (answer.body as { error?: { fields?: { field?: unknown }[] } } | null)?.error?.fields?.[0]?.field;

const now = (w: IdentityInstance): number => Math.floor(w.clock.ms / 1000);

describe('agreeing again to a later wording (#3982)', () => {
  it('records the later wording and keeps the one it supersedes, read back through the account and the export', async () => {
    const w = await start();
    const anna = await signUp(w, CONSENTED);
    const signedUpAt = now(w);
    w.clock.ms += 86_400_000;

    const agreed = await agree(w, anna, {
      consentsToHealthData: true,
      healthDataConsentVersion: LATER,
    });
    expect(agreed.status, JSON.stringify(agreed.body)).toBe(200);
    // The route answers the account, as `POST /v1/auth/adult` does.
    expect((agreed.body as Consent).healthDataConsentVersion).toBe(LATER);

    expect(await accountOf(w, anna)).toEqual({
      healthDataConsentedAt: now(w),
      healthDataConsentVersion: LATER,
    });
    const exported = await exportOf(w, anna);
    expect(exported.athlete.healthDataConsentVersion).toBe(LATER);
    expect(exported.earlierHealthDataConsents).toEqual([
      { version: FIRST, consentedAt: signedUpAt, supersededAt: now(w) },
    ]);
  });

  it('changes nothing for the same wording, or an older one an older app still shows', async () => {
    const w = await start();
    const anna = await signUp(w, CONSENTED);
    const first = await accountOf(w, anna);
    w.clock.ms += 60_000;

    const same = await agree(w, anna, CONSENTED);
    expect(same.status, JSON.stringify(same.body)).toBe(200);
    // The first time stays: agreeing to the same words again is not a new consent.
    expect(await accountOf(w, anna)).toEqual(first);
    expect((await exportOf(w, anna)).earlierHealthDataConsents).toEqual([]);

    await agree(w, anna, { consentsToHealthData: true, healthDataConsentVersion: LATER });
    const later = await accountOf(w, anna);
    w.clock.ms += 60_000;
    const older = await agree(w, anna, CONSENTED);
    expect(older.status, JSON.stringify(older.body)).toBe(200);
    expect(await accountOf(w, anna)).toEqual(later);
    expect((await exportOf(w, anna)).earlierHealthDataConsents).toHaveLength(1);
  });

  it('records a first consent for an account that never gave one, with nothing earlier', async () => {
    const w = await start();
    const bea = await signUp(w);
    expect(await accountOf(w, bea)).toEqual({
      healthDataConsentedAt: null,
      healthDataConsentVersion: null,
    });

    const agreed = await agree(w, bea, CONSENTED);
    expect(agreed.status, JSON.stringify(agreed.body)).toBe(200);
    expect(await accountOf(w, bea)).toEqual({
      healthDataConsentedAt: now(w),
      healthDataConsentVersion: FIRST,
    });
    expect((await exportOf(w, bea)).earlierHealthDataConsents).toEqual([]);
  });

  it('refuses no consent, or a wording the instance does not know, and writes nothing', async () => {
    const w = await start();
    const anna = await signUp(w, CONSENTED);
    const before = await accountOf(w, anna);
    w.clock.ms += 60_000;
    for (const [field, body] of [
      ['consentsToHealthData', { consentsToHealthData: false, healthDataConsentVersion: LATER }],
      ['healthDataConsentVersion', { consentsToHealthData: true, healthDataConsentVersion: 'x' }],
    ] as const) {
      const refused = await agree(w, anna, body);
      expect(codeIn(refused), field).toBe('validation_failed');
      expect(fieldIn(refused), field).toBe(field);
    }
    // Both fields are required by the route's schema.
    expect(codeIn(await agree(w, anna, { healthDataConsentVersion: LATER }))).toBe(
      'validation_failed',
    );
    expect(await accountOf(w, anna)).toEqual(before);
    expect((await exportOf(w, anna)).earlierHealthDataConsents).toEqual([]);
  });

  it('refuses a caller with no session, and touches only the caller’s own consent', async () => {
    const w = await start();
    const anna = await signUp(w, CONSENTED);
    const bea = await signUp(w, CONSENTED);
    const beaBefore = await accountOf(w, bea);
    w.clock.ms += 60_000;

    const anonymous = await w.call('POST', '/v1/auth/health-data-consent', {
      body: { consentsToHealthData: true, healthDataConsentVersion: LATER },
    });
    expect(codeIn(anonymous)).toBe('unauthenticated');

    await agree(w, anna, { consentsToHealthData: true, healthDataConsentVersion: LATER });
    expect(await accountOf(w, bea)).toEqual(beaBefore);
    expect((await exportOf(w, bea)).earlierHealthDataConsents).toEqual([]);
    expect(
      await w.freshRead((store) => store.listEarlierHealthDataConsents(bea.athleteId)),
    ).toEqual([]);
  });
});

describe('which consent supersedes which (#3982)', () => {
  it('lets a newer wording supersede an older one or none, and nothing else', async () => {
    const real = await vi.importActual<typeof consentModule>('./health-data-consent.ts');
    const list = ['2026-12-08', '2027-03-01', '2027-06-01'];
    expect(real.supersedesHealthDataConsent('2027-03-01', '2026-12-08', list)).toBe(true);
    expect(real.supersedesHealthDataConsent('2027-06-01', '2026-12-08', list)).toBe(true);
    expect(real.supersedesHealthDataConsent('2027-03-01', '2027-03-01', list)).toBe(false);
    expect(real.supersedesHealthDataConsent('2026-12-08', '2027-03-01', list)).toBe(false);
    // A consent given before migration 0059 recorded a version.
    expect(real.supersedesHealthDataConsent('2026-12-08', null, list)).toBe(true);
    // A version this instance does not list, recorded by a later release
    // before a rollback: kept, whichever listed version is agreed to.
    expect(real.supersedesHealthDataConsent('2027-06-01', '2027-09-01', list)).toBe(false);
    expect(real.supersedesHealthDataConsent('2026-12-08', '2027-09-01', list)).toBe(false);
    // The real list, by default: its one wording does not supersede itself.
    expect(real.supersedesHealthDataConsent(FIRST, FIRST)).toBe(false);
  });
});

describe('the store’s side of a consent given again (#3982)', () => {
  it('moves a consent given before versions were kept, as one with no version', async () => {
    harness = await createStoreHarness();
    const store = harness;
    await store.write((s) =>
      s.registerAthlete({ ...registrationFixture(ATHLETE_A), healthDataConsentVersion: undefined }),
    );
    const before = await store.read((s) => s.accountDetails(ATHLETE_A));
    expect(before.healthDataConsentVersion).toBeNull();
    expect(before.healthDataConsentedAt).not.toBeNull();

    const recorded = await store.write((s) =>
      s.agreeToHealthData(ATHLETE_A, FIRST, 1_800_000_000, (stored) => stored === null),
    );
    expect(recorded).toBe('recorded');
    expect(await store.read((s) => s.accountDetails(ATHLETE_A))).toMatchObject({
      healthDataConsentedAt: 1_800_000_000,
      healthDataConsentVersion: FIRST,
    });
    expect(await store.read((s) => s.listEarlierHealthDataConsents(ATHLETE_A))).toEqual([
      {
        athleteId: ATHLETE_A,
        version: null,
        consentedAt: before.healthDataConsentedAt,
        supersededAt: 1_800_000_000,
      },
    ]);
  });

  it('keeps a consent to a version this instance does not list, after a rollback', async () => {
    const real = await vi.importActual<typeof consentModule>('./health-data-consent.ts');
    harness = await createStoreHarness();
    const store = harness;
    // Recorded by a later release that knew a wording this one does not.
    const UNLISTED = '2099-06-01';
    await store.write((s) =>
      s.registerAthlete({ ...registrationFixture(ATHLETE_A), healthDataConsentVersion: UNLISTED }),
    );
    const before = await store.read((s) => s.accountDetails(ATHLETE_A));
    expect(before.healthDataConsentVersion).toBe(UNLISTED);

    expect(
      await store.write((s) =>
        s.agreeToHealthData(ATHLETE_A, LATER, 1_800_000_000, (stored) =>
          real.supersedesHealthDataConsent(LATER, stored, [FIRST, LATER]),
        ),
      ),
    ).toBe('kept');
    expect(await store.read((s) => s.accountDetails(ATHLETE_A))).toEqual(before);
    expect(await store.read((s) => s.listEarlierHealthDataConsents(ATHLETE_A))).toEqual([]);
  });

  it('keeps the stored consent when it is not superseded, and answers not_found for no athlete', async () => {
    harness = await createStoreHarness();
    const store = harness;
    await store.write((s) => s.registerAthlete(registrationFixture(ATHLETE_A)));
    const before = await store.read((s) => s.accountDetails(ATHLETE_A));
    expect(
      await store.write((s) => s.agreeToHealthData(ATHLETE_A, LATER, 1_800_000_000, () => false)),
    ).toBe('kept');
    expect(await store.read((s) => s.accountDetails(ATHLETE_A))).toEqual(before);
    expect(await store.read((s) => s.listEarlierHealthDataConsents(ATHLETE_A))).toEqual([]);
    expect(
      await store.write((s) => s.agreeToHealthData('nobody', LATER, 1_800_000_000, () => true)),
    ).toBe('not_found');
  });
});
