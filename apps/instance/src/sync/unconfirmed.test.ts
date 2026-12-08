// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **No sync before the hosted sign-up's address is confirmed** (#3910, ADR
 * 0105 D-7), and none without the consent to health data (#3918's review,
 * moved to #3910): on an instance whose sign-up requires usernames, every sync
 * write answers `account_unconfirmed` until the account has both, while the
 * reads, the export and every deletion stay open. A moderator's account is
 * never held, and no other mode holds anybody (ADR 0036 D-3 (a)).
 *
 * Every case goes through the sealed route a device calls, and what was kept
 * is read back through the manifest a device reads.
 */

import { afterEach, describe, expect, it } from 'vitest';

import { ERASE_ACCOUNT_PURPOSE } from '@onyourleft/domain';

import {
  startIdentityInstance,
  testDevice,
  type IdentityInstance,
  type TestDevice,
} from '../auth/identity-testing.ts';
import { ROUTES } from '../routes.ts';
import { SYNC_ROUTES } from './routes.ts';
import { authorised, corpusFile, uploadBody } from './sync-testing.ts';

let world: IdentityInstance | undefined;
afterEach(async () => {
  await world?.close();
  world = undefined;
});

type Options = Parameters<typeof startIdentityInstance>[0];

async function start(options: Options = {}): Promise<IdentityInstance> {
  world = await startIdentityInstance({
    bodyLimitBytes: 256 * 1024,
    emailRecovery: true,
    usernames: 'required',
    ...options,
  });
  return world;
}

interface Rider {
  readonly device: TestDevice;
  readonly token: string;
  readonly athleteId: string;
  readonly recoveryCodes: string[];
}

/** Everything the hosted sign-up asks for (#3509). */
const HOSTED_FIELDS = (name: string) => ({
  username: name,
  recoveryEmail: `${name}@example.org`,
  confirmsAdult: true,
  consentsToHealthData: true,
});

async function signUp(w: IdentityInstance, extra: Record<string, unknown> = {}): Promise<Rider> {
  const device = await testDevice();
  const signed = await w.signIn(device, extra);
  expect(signed.status, JSON.stringify(signed.body)).toBe(200);
  return {
    device,
    token: signed.body.sessionToken as string,
    athleteId: signed.body.athleteId as string,
    recoveryCodes: signed.body.recoveryCodes as string[],
  };
}

/** Confirm the address mailed last, as the rider does from the mail's code. */
async function confirmMailed(w: IdentityInstance, rider: Rider): Promise<void> {
  await w.identity.mailSettled();
  const token = w.confirmations.at(-1)?.token;
  expect(token).toBeDefined();
  const confirmed = await w.call('POST', '/v1/auth/recovery-email/confirm', {
    token: rider.token,
    body: { token },
  });
  expect(confirmed.status, JSON.stringify(confirmed.body)).toBe(204);
}

const codeOf = async (answer: Response): Promise<unknown> =>
  ((await answer.clone().json()) as { error?: { code?: unknown } } | null)?.error?.code;

const SOME_CONTENT = 'a'.repeat(64);

/** One call of each sync write route, by its operation. */
function writes(
  w: IdentityInstance,
  rider: Rider,
  content: string,
): Record<string, () => Promise<Response>> {
  return {
    ingestRecord: async () =>
      authorised(
        w,
        rider.token,
        'POST',
        '/v1/sync/records',
        await uploadBody(rider.device, corpusFile('nominal-ride.gpx')),
      ),
    putSyncItem: () =>
      authorised(w, rider.token, 'POST', '/v1/sync/items/note/note-1', { body: 'a note' }),
    setRaceConsent: () =>
      authorised(w, rider.token, 'POST', `/v1/sync/records/${content}/race-consent`, {
        mayBeRaced: true,
      }),
    setActivityVisibility: () =>
      authorised(w, rider.token, 'POST', `/v1/sync/records/${content}/visibility`, {
        visibility: 'public',
      }),
    setRaceRoute: () =>
      authorised(w, rider.token, 'POST', `/v1/sync/records/${content}/race-route`, {
        routeSha256: null,
      }),
  };
}

async function manifestOf(w: IdentityInstance, rider: Rider) {
  const answer = await authorised(w, rider.token, 'GET', '/v1/sync/manifest');
  expect(answer.status).toBe(200);
  return ((await answer.json()) as { items: { kind: string; key: string }[] }).items;
}

async function ingest(w: IdentityInstance, rider: Rider): Promise<Response> {
  return authorised(
    w,
    rider.token,
    'POST',
    '/v1/sync/records',
    await uploadBody(rider.device, corpusFile('nominal-ride.gpx')),
  );
}

describe('which routes are sync writes (#3910)', () => {
  it('is every POST among the sync routes, and no read or deletion', () => {
    const declared = SYNC_ROUTES.filter((route) => route.keepsRiderData === true);
    expect(declared.map((route) => route.operationId).sort()).toEqual(
      [
        'ingestRecord',
        'putSyncItem',
        'setActivityVisibility',
        'setRaceConsent',
        'setRaceRoute',
      ].sort(),
    );
    for (const route of SYNC_ROUTES) {
      expect(route.keepsRiderData === true, route.operationId).toBe(route.method === 'POST');
      if (route.keepsRiderData === true) {
        expect(route.errors, route.operationId).toContain('account_unconfirmed');
      }
    }
    // No route outside sync declares it: the hold is about what a rider syncs.
    expect(
      ROUTES.filter((route) => route.keepsRiderData === true && !SYNC_ROUTES.includes(route)),
    ).toEqual([]);
  });
});

describe('the hosted sign-up holds sync until the address is confirmed (#3910)', () => {
  it('refuses every sync write with its own code, keeps nothing, and lets it through once confirmed', async () => {
    const w = await start();
    const anna = await signUp(w, HOSTED_FIELDS('anna'));

    for (const [operation, call] of Object.entries(writes(w, anna, SOME_CONTENT))) {
      const refused = await call();
      expect(refused.status, operation).toBe(403);
      expect(await codeOf(refused), operation).toBe('account_unconfirmed');
    }
    // Read back through the manifest a device reads: nothing was kept.
    expect(await manifestOf(w, anna)).toEqual([]);

    await confirmMailed(w, anna);
    const sent = await ingest(w, anna);
    expect(sent.status, await sent.clone().text()).toBe(200);
    const { contentSha256 } = (await sent.json()) as { contentSha256: string };
    for (const [operation, call] of Object.entries(writes(w, anna, contentSha256))) {
      if (operation === 'ingestRecord') continue;
      const answer = await call();
      expect(answer.status, `${operation}: ${await answer.clone().text()}`).toBe(200);
    }
    const kept = await manifestOf(w, anna);
    expect(kept.map((item) => item.kind).sort()).toEqual(['activity', 'note']);
  });

  it('keeps reads, the export and deletion open to a rider it holds', async () => {
    const w = await start();
    const bea = await signUp(w, HOSTED_FIELDS('bea'));

    for (const path of ['/v1/sync/manifest', '/v1/activities', '/v1/account/export']) {
      const read = await authorised(w, bea.token, 'GET', path);
      expect(read.status, path).toBe(200);
    }
    const item = await authorised(w, bea.token, 'GET', '/v1/sync/items/note/note-1');
    expect(await codeOf(item)).toBe('not_found');
    const deletedItem = await authorised(w, bea.token, 'DELETE', '/v1/sync/items/note/note-1');
    expect(await codeOf(deletedItem)).toBe('not_found');

    const erase = await bea.device.statement(await w.nonceFor(bea.device), {
      purpose: ERASE_ACCOUNT_PURPOSE,
      issuedAt: Math.floor(w.clock.ms / 1000),
    });
    const erased = await authorised(w, bea.token, 'DELETE', '/v1/account', { statement: erase });
    expect(erased.status, await erased.clone().text()).toBe(204);
    expect(await w.freshRead((store) => store.getAthlete(bea.athleteId))).toBeUndefined();
  });

  it('holds an account with a confirmed address and no consent to health data — one made before the switch', async () => {
    const w = await start();
    // An account registered while the instance took no consent: written as
    // that registration wrote it, with no consent date.
    const device = await testDevice();
    await w.freshRead((store) =>
      store.registerAthlete({
        athlete: {
          id: 'before-the-switch',
          displayName: 'Rider',
          createdAt: Math.floor(w.clock.ms / 1000),
          registrationState: 'active',
        },
        key: {
          publicKey: device.publicKey,
          athleteId: 'before-the-switch',
          addedAt: Math.floor(w.clock.ms / 1000),
          revokedAt: null,
        },
        recoveryCodeSha256s: [],
      }),
    );
    const signed = await w.signIn(device);
    expect(signed.status, JSON.stringify(signed.body)).toBe(200);
    const cat: Rider = {
      device,
      token: signed.body.sessionToken as string,
      athleteId: 'before-the-switch',
      recoveryCodes: [],
    };
    const given = await w.call('POST', '/v1/auth/recovery-email', {
      token: cat.token,
      body: { address: 'cat@example.org' },
    });
    expect(given.status, JSON.stringify(given.body)).toBe(204);
    await confirmMailed(w, cat);
    expect((await w.freshRead((store) => store.listRecoveryEmails(cat.athleteId))).length).toBe(1);

    const refused = await ingest(w, cat);
    expect(await codeOf(refused)).toBe('account_unconfirmed');
    expect(await manifestOf(w, cat)).toEqual([]);
  });

  it('does not hold a moderator’s key, which registers without either', async () => {
    const owner = await testDevice();
    const w = await start({ moderators: { owner: owner.publicKey } });
    const signed = await w.signIn(owner);
    expect(signed.status, JSON.stringify(signed.body)).toBe(200);
    const moderator: Rider = {
      device: owner,
      token: signed.body.sessionToken as string,
      athleteId: signed.body.athleteId as string,
      recoveryCodes: [],
    };
    const sent = await ingest(w, moderator);
    expect(sent.status, await sent.clone().text()).toBe(200);
    expect((await manifestOf(w, moderator)).map((item) => item.kind)).toEqual(['activity']);
  });
});

describe('no other sign-up holds anybody (#3910, ADR 0036 D-3 (a))', () => {
  for (const usernames of ['off', 'on'] as const) {
    it(`syncs an unconfirmed address with no consent where usernames are ${usernames}`, async () => {
      const w = await start({ usernames });
      const dee = await signUp(w, { recoveryEmail: 'dee@example.org' });
      const sent = await ingest(w, dee);
      expect(sent.status, await sent.clone().text()).toBe(200);
      expect((await manifestOf(w, dee)).map((item) => item.kind)).toEqual(['activity']);
    });
  }
});
