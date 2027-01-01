// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **Nothing kept before the hosted sign-up's address is confirmed** (#3910,
 * ADR 0105 D-7), and nothing without the consent to health data (#3918's
 * review, moved to #3910): on an instance whose sign-up requires usernames,
 * every route `held` `whileUnconfirmed` — each that stores rider content,
 * widens who may see it, or spends the operator's money (the owner's ruling of
 * 2026-12-08) — answers `account_unconfirmed` until the account has both,
 * unless the request only narrows. The reads, the export, every deletion and
 * every other `open` route stay open. A moderator is exempt from the address
 * half only, and no other mode holds anybody (ADR 0036 D-3 (a)).
 *
 * Every case goes through the sealed route a device calls, and what was kept
 * is read back through the manifest, the export or the listing a device reads.
 */

import { afterEach, describe, expect, it } from 'vitest';

import { ERASE_ACCOUNT_PURPOSE } from '@onyourleft/domain';

import { CURRENT_HEALTH_DATA_CONSENT_VERSION } from '../auth/health-data-consent.ts';
import {
  startIdentityInstance,
  testDevice,
  type IdentityInstance,
  type TestDevice,
} from '../auth/identity-testing.ts';
import { EVENTS_ON } from '../events/events-testing.ts';
import { json, type Route } from '../route-kit.ts';
import { ROUTES } from '../routes.ts';
import { definitionFixture } from '../segments/segments-testing.ts';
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
  healthDataConsentVersion: CURRENT_HEALTH_DATA_CONSENT_VERSION,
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
const ROUTE_SHA256 = 'b'.repeat(64);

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
        routeSha256: ROUTE_SHA256,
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

/** A non-GET route a signed-in device calls: each must say what the hold does to it. */
const isSessionWrite = (route: Route): boolean =>
  route.auth === 'session' && route.method !== 'GET';

/**
 * The held set, written out so a route moving between held and open is a
 * line in this file's diff a reviewer reads. The owner's ruling of 2026-12-08:
 * what stores rider content, widens who may see it, or spends the operator's
 * money (a model, a room's seat).
 */
const HELD = [
  // Sync (#3910's first scope).
  'ingestRecord',
  'putSyncItem',
  'setActivityVisibility',
  'setRaceConsent',
  'setRaceRoute',
  // Segments: published to every rider, and flags that change others' boards.
  'publishSegment',
  'shareSegmentEfforts',
  'flagSegmentEffort',
  'flagSegmentHazard',
  // Upcoming group rides: reads, held by ADR 0128 D-2.2 all the same (#5129).
  'listEvents',
  'getEvent',
  'joinEvent',
  // Rooms: a GPX kept for the room's life, results kept, a seat on the box.
  'createRoom',
  'createRoomTicket',
  'joinRoom',
  'joinPublicRoom',
  'startRoom',
  // AI: a ride summary stored and sent to a model, or a model call.
  'startAnalysisJob',
  'startReplanJob',
  'warmReplanModel',
  'setHostedModelKey',
  'recordHostedConsent',
  'sendHostedTestQuestion',
  // History search: an embedding-model call per search.
  'searchHistory',
  'recordBotTacticsConsent',
  'startBotTacticsRace',
  'decideBotTactics',
  'decidePacer',
  'warmPacer',
  // The side camera: a picture of the rider, sent to a model.
  'lookAtSidePicture',
].sort();

describe('which routes the hold covers (#3910)', () => {
  it('is a choice every non-GET session route makes, and no other route', () => {
    const undeclared = ROUTES.filter(
      (route) => isSessionWrite(route) && route.whileUnconfirmed === undefined,
    ).map((route) => route.operationId);
    expect(undeclared, 'say `whileUnconfirmed: held` or `open`').toEqual([]);
    // A route with no session has no account to hold, and a read keeps
    // nothing: a session GET that declares says `held` (#3988). Those of the
    // upcoming group rides do, by ADR 0128 D-2.2 (#5129).
    expect(
      ROUTES.filter(
        (route) =>
          !isSessionWrite(route) &&
          route.whileUnconfirmed !== undefined &&
          !(route.auth === 'session' && route.whileUnconfirmed === 'held'),
      ).map((route) => route.operationId),
    ).toEqual([]);
  });

  it('holds exactly the routes that keep, widen or spend, and says so in each one’s errors', () => {
    const held = ROUTES.filter((route) => route.whileUnconfirmed === 'held');
    expect(held.map((route) => route.operationId).sort()).toEqual(HELD);
    for (const route of ROUTES) {
      expect(route.errors?.includes('account_unconfirmed') === true, route.operationId).toBe(
        route.whileUnconfirmed === 'held',
      );
      // Only a held route has anything to narrow past.
      if (route.narrows !== undefined) expect(route.whileUnconfirmed).toBe('held');
    }
    expect(
      ROUTES.filter((route) => route.narrows !== undefined)
        .map((route) => route.operationId)
        .sort(),
    ).toEqual(['setActivityVisibility', 'setRaceConsent', 'setRaceRoute', 'shareSegmentEfforts']);
  });

  it('refuses every held route to a held rider and lets every open one past, through the handler', async () => {
    // Each declared route, its area flags dropped so no `unavailable` comes
    // first, and its handler a stub: what is read here is the handler's hold.
    const reached: string[] = [];
    const AREAS = [
      'sync',
      'history',
      'rooms',
      'analysis',
      'hostedSettings',
      'tactics',
      'sidePose',
      'segments',
      'events',
      'routing',
      'operate',
    ] as const;
    const stubbed: Route[] = ROUTES.map((route) => {
      if (route.whileUnconfirmed === undefined) return route;
      const copy: Record<string, unknown> = { ...route };
      for (const area of AREAS) delete copy[area];
      copy.handle = () => {
        reached.push(route.operationId);
        return json({});
      };
      return copy as unknown as Route;
    });
    const w = await start({ routes: stubbed, ...EVENTS_ON });
    const eve = await signUp(w, HOSTED_FIELDS('eve'));
    const declared = stubbed.filter((route) => route.whileUnconfirmed !== undefined);
    expect(declared.length).toBeGreaterThan(HELD.length);

    for (const route of declared) {
      const path = route.path.replace(/\{[^}]+\}/g, SOME_CONTENT);
      const answer = await authorised(w, eve.token, route.method, path, {});
      const code = await codeOf(answer);
      if (route.whileUnconfirmed === 'held') {
        expect(code, route.operationId).toBe('account_unconfirmed');
        expect(reached, route.operationId).not.toContain(route.operationId);
      } else {
        expect(code, route.operationId).not.toBe('account_unconfirmed');
      }
    }
    // An open route the rider may reach at all is answered by its handler.
    expect(reached).toEqual(
      expect.arrayContaining(['deleteSyncItem', 'eraseAccount', 'withdrawSegment']),
    );
  });

  it('holds a non-GET session route that declares neither, at runtime: it fails closed', async () => {
    // The first case fails such a route in review; this is the handler's own
    // answer if one ships anyway (#3910's security review).
    // `putSyncItem` with its declaration taken out, its handler a stub.
    let reached = 0;
    const undeclared: Route[] = ROUTES.map((route) => {
      if (route.operationId !== 'putSyncItem') return route;
      const copy: Record<string, unknown> = { ...route };
      delete copy.whileUnconfirmed;
      delete copy.sync;
      copy.handle = () => {
        reached += 1;
        return json({});
      };
      return copy as unknown as Route;
    });
    const w = await start({ routes: undeclared });
    const eve = await signUp(w, HOSTED_FIELDS('eve'));
    const put = () => authorised(w, eve.token, 'POST', '/v1/sync/items/note/note-1', {});
    expect(await codeOf(await put())).toBe('account_unconfirmed');
    expect(reached).toBe(0);
    // A read that declares nothing stays open, as every GET does.
    expect((await authorised(w, eve.token, 'GET', '/v1/sync/manifest')).status).toBe(200);
    // Once the address is confirmed, the same write is answered.
    await confirmMailed(w, eve);
    const later = await put();
    expect(later.status, await later.clone().text()).toBe(200);
    expect(reached).toBe(1);
  });

  it('holds an undeclared DELETE too, and a GET that declares `held` (#3988)', async () => {
    // `deleteSyncItem` with its declaration taken out, and the manifest read
    // declaring `held` as a GET that spent would: both handlers stubs.
    const reached: string[] = [];
    const changed: Route[] = ROUTES.map((route) => {
      if (route.operationId !== 'deleteSyncItem' && route.operationId !== 'getSyncManifest') {
        return route;
      }
      const copy: Record<string, unknown> = { ...route };
      delete copy.sync;
      if (route.operationId === 'deleteSyncItem') delete copy.whileUnconfirmed;
      else copy.whileUnconfirmed = 'held';
      copy.handle = () => {
        reached.push(route.operationId);
        return json({});
      };
      return copy as unknown as Route;
    });
    const w = await start({ routes: changed });
    const eve = await signUp(w, HOSTED_FIELDS('eve'));
    const remove = () => authorised(w, eve.token, 'DELETE', '/v1/sync/items/note/note-1', {});
    const read = () => authorised(w, eve.token, 'GET', '/v1/sync/manifest');
    expect(await codeOf(await remove())).toBe('account_unconfirmed');
    expect(await codeOf(await read())).toBe('account_unconfirmed');
    expect(reached).toEqual([]);
    await confirmMailed(w, eve);
    expect((await remove()).status).toBe(200);
    expect((await read()).status).toBe(200);
    expect(reached).toEqual(['deleteSyncItem', 'getSyncManifest']);
  });

  it('lets a narrowing request past only with the one field it names (#3988)', async () => {
    // `setActivityVisibility` whose narrowing test takes any value, its
    // handler a stub: what is read here is the shape the handler checks.
    let reached = 0;
    const lenient: Route[] = ROUTES.map((route) => {
      if (route.operationId !== 'setActivityVisibility') return route;
      const copy: Record<string, unknown> = { ...route };
      delete copy.sync;
      copy.narrows = { field: 'visibility', to: () => true };
      copy.handle = () => {
        reached += 1;
        return json({});
      };
      return copy as unknown as Route;
    });
    const w = await start({ routes: lenient });
    const eve = await signUp(w, HOSTED_FIELDS('eve'));
    const post = (body: unknown) =>
      authorised(w, eve.token, 'POST', `/v1/sync/records/${SOME_CONTENT}/visibility`, body);
    expect(await codeOf(await post({ mayBeRaced: true })), 'another field').toBe(
      'account_unconfirmed',
    );
    expect(await codeOf(await post({})), 'no field').toBe('account_unconfirmed');
    expect(reached).toBe(0);
    expect((await post({ visibility: 'public' })).status).toBe(200);
    expect(reached).toBe(1);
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

  it('lets an account made before the switch through once it gives the consent after sign-up (#3974)', async () => {
    const w = await start();
    const device = await testDevice();
    const at = Math.floor(w.clock.ms / 1000);
    await w.freshRead((store) =>
      store.registerAthlete({
        athlete: {
          id: 'later-consent',
          displayName: 'Rider',
          createdAt: at,
          registrationState: 'active',
        },
        key: {
          publicKey: device.publicKey,
          athleteId: 'later-consent',
          addedAt: at,
          revokedAt: null,
        },
        recoveryCodeSha256s: [],
      }),
    );
    const signed = await w.signIn(device);
    expect(signed.status, JSON.stringify(signed.body)).toBe(200);
    const dan: Rider = {
      device,
      token: signed.body.sessionToken as string,
      athleteId: 'later-consent',
      recoveryCodes: [],
    };
    const consent = () =>
      w.call('POST', '/v1/auth/health-data-consent', {
        token: dan.token,
        body: {
          consentsToHealthData: true,
          healthDataConsentVersion: CURRENT_HEALTH_DATA_CONSENT_VERSION,
        },
      });

    // The consent alone is half: the address is still to be confirmed.
    const given = await consent();
    expect(given.status, JSON.stringify(given.body)).toBe(200);
    expect(await codeOf(await ingest(w, dan))).toBe('account_unconfirmed');
    expect(await manifestOf(w, dan)).toEqual([]);

    const added = await w.call('POST', '/v1/auth/recovery-email', {
      token: dan.token,
      body: { address: 'dan@example.org' },
    });
    expect(added.status, JSON.stringify(added.body)).toBe(204);
    await confirmMailed(w, dan);

    const kept = await ingest(w, dan);
    expect(kept.status, await kept.clone().text()).toBe(200);
    expect((await manifestOf(w, dan)).map((item) => item.kind)).toContain('activity');
  });

  it('lets a rider with a confirmed address through once the consent is given, in that order too (#3974)', async () => {
    const w = await start();
    const device = await testDevice();
    const at = Math.floor(w.clock.ms / 1000);
    await w.freshRead((store) =>
      store.registerAthlete({
        athlete: {
          id: 'address-first',
          displayName: 'Rider',
          createdAt: at,
          registrationState: 'active',
        },
        key: {
          publicKey: device.publicKey,
          athleteId: 'address-first',
          addedAt: at,
          revokedAt: null,
        },
        recoveryCodeSha256s: [],
      }),
    );
    const signed = await w.signIn(device);
    const eve: Rider = {
      device,
      token: signed.body.sessionToken as string,
      athleteId: 'address-first',
      recoveryCodes: [],
    };
    expect(
      (
        await w.call('POST', '/v1/auth/recovery-email', {
          token: eve.token,
          body: { address: 'eve@example.org' },
        })
      ).status,
    ).toBe(204);
    await confirmMailed(w, eve);
    expect(await codeOf(await ingest(w, eve))).toBe('account_unconfirmed');

    const given = await w.call('POST', '/v1/auth/health-data-consent', {
      token: eve.token,
      body: {
        consentsToHealthData: true,
        healthDataConsentVersion: CURRENT_HEALTH_DATA_CONSENT_VERSION,
      },
    });
    expect(given.status, JSON.stringify(given.body)).toBe(200);
    const kept = await ingest(w, eve);
    expect(kept.status, await kept.clone().text()).toBe(200);
    expect((await manifestOf(w, eve)).map((item) => item.kind)).toContain('activity');
  });

  it('holds a moderator to the consent half only: no address needed, a consent date is', async () => {
    const owner = await testDevice();
    const w = await start({ moderators: { owner: owner.publicKey } });
    // A moderator's key registers without an address; this one gave the consent.
    const signed = await w.signIn(owner, {
      consentsToHealthData: true,
      healthDataConsentVersion: CURRENT_HEALTH_DATA_CONSENT_VERSION,
    });
    expect(signed.status, JSON.stringify(signed.body)).toBe(200);
    const moderator: Rider = {
      device: owner,
      token: signed.body.sessionToken as string,
      athleteId: signed.body.athleteId as string,
      recoveryCodes: [],
    };
    expect(await w.freshRead((store) => store.listRecoveryEmails(moderator.athleteId))).toEqual([]);
    const sent = await ingest(w, moderator);
    expect(sent.status, await sent.clone().text()).toBe(200);
    expect((await manifestOf(w, moderator)).map((item) => item.kind)).toEqual(['activity']);
  });

  it('holds a moderator who registered with no consent to health data', async () => {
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
    const refused = await ingest(w, moderator);
    expect(await codeOf(refused)).toBe('account_unconfirmed');
    expect(await manifestOf(w, moderator)).toEqual([]);
  });

  it('releases that moderator once they give the consent on their own account (#3982)', async () => {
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
    expect(await codeOf(await ingest(w, moderator))).toBe('account_unconfirmed');
    // Open while the account is held: the consent is what releases it.
    const agreed = await w.call('POST', '/v1/auth/health-data-consent', {
      token: moderator.token,
      body: {
        consentsToHealthData: true,
        healthDataConsentVersion: CURRENT_HEALTH_DATA_CONSENT_VERSION,
      },
    });
    expect(agreed.status, JSON.stringify(agreed.body)).toBe(200);
    const sent = await ingest(w, moderator);
    expect(sent.status, await sent.clone().text()).toBe(200);
    expect((await manifestOf(w, moderator)).map((item) => item.kind)).toEqual(['activity']);
  });

  it('holds a segment from a held rider, and lists it once the address is confirmed', async () => {
    const w = await start();
    const fay = await signUp(w, HOSTED_FIELDS('fay'));
    const publish = () =>
      authorised(w, fay.token, 'POST', '/v1/segments', { segment: definitionFixture() });
    const listed = async () => {
      const answer = await authorised(w, fay.token, 'GET', '/v1/segments');
      expect(answer.status).toBe(200);
      return ((await answer.json()) as { items: unknown[] }).items;
    };

    expect(await codeOf(await publish())).toBe('account_unconfirmed');
    expect(await listed()).toEqual([]);

    await confirmMailed(w, fay);
    const published = await publish();
    expect(published.status, await published.clone().text()).toBe(200);
    expect(await listed()).toHaveLength(1);
  });

  it('lets a rider held after a recovery reset pull back what is out there, and nothing more', async () => {
    const w = await start();
    const gil = await signUp(w, HOSTED_FIELDS('gil'));
    await confirmMailed(w, gil);
    const sent = await ingest(w, gil);
    expect(sent.status, await sent.clone().text()).toBe(200);
    const { contentSha256 } = (await sent.json()) as { contentSha256: string };
    for (const call of Object.values(writes(w, gil, contentSha256)).slice(2)) {
      const answer = await call();
      expect(answer.status, await answer.clone().text()).toBe(200);
    }
    const published = await authorised(w, gil.token, 'POST', '/v1/segments', {
      segment: definitionFixture(),
    });
    expect(published.status, await published.clone().text()).toBe(200);
    const { segmentId } = (await published.json()) as { segmentId: string };
    const share = (efforts: unknown[]) =>
      authorised(w, gil.token, 'POST', `/v1/segments/${segmentId}/efforts/${contentSha256}`, {
        efforts,
      });

    // The reset a rider makes when they think somebody else got in: it
    // unbinds the address, so the account is held again.
    const reset = await w.call('POST', '/v1/auth/recovery/reset', {
      token: gil.token,
      body: { recoveryCode: gil.recoveryCodes[0] },
    });
    expect(reset.status, JSON.stringify(reset.body)).toBe(200);
    expect(await codeOf(await ingest(w, gil))).toBe('account_unconfirmed');

    const post = (path: string, body: unknown) =>
      authorised(w, gil.token, 'POST', `/v1/sync/records/${contentSha256}/${path}`, body);
    /** The one ride, read back through the export a device reads. */
    const exportedActivity = async () => {
      const exported = await authorised(w, gil.token, 'GET', '/v1/account/export');
      const { activities } = (await exported.json()) as {
        activities: { visibility: string; mayBeRaced: boolean; raceRouteSha256: string | null }[];
      };
      expect(activities).toHaveLength(1);
      return activities[0];
    };
    // Widening, or merely changing, is still held.
    expect(await codeOf(await post('visibility', { visibility: 'followers' }))).toBe(
      'account_unconfirmed',
    );
    expect(await codeOf(await post('race-route', { routeSha256: 'c'.repeat(64) }))).toBe(
      'account_unconfirmed',
    );
    // Narrowing is not.
    for (const [path, body] of [
      ['visibility', { visibility: 'private' }],
      ['race-consent', { mayBeRaced: false }],
      ['race-route', { routeSha256: null }],
    ] as const) {
      const answer = await post(path, body);
      expect(answer.status, `${path}: ${await answer.clone().text()}`).toBe(200);
    }
    // Sharing a ride's efforts is held; withdrawing them (none) is not.
    expect(
      await codeOf(await share([{ startedAt: 0, elapsedSeconds: 10, visibility: 'public' }])),
    ).toBe('account_unconfirmed');
    const withdrawn = await share([]);
    expect(withdrawn.status, await withdrawn.clone().text()).toBe(200);

    // A narrowing value carrying a second, widening field is held, on each of
    // the four narrowing routes (#3988, route-kit.ts §`narrows`): the
    // handler checks the body's shape, not the route's handler. Read back
    // after each, so one cannot hide the other.
    const widening: readonly (readonly [string, () => Promise<Response>])[] = [
      ['visibility', () => post('visibility', { visibility: 'private', mayBeRaced: true })],
      ['race-consent', () => post('race-consent', { mayBeRaced: false, visibility: 'public' })],
      [
        'race-route',
        () => post('race-route', { routeSha256: null, mayBeRaced: true, visibility: 'public' }),
      ],
      [
        'efforts',
        () =>
          authorised(w, gil.token, 'POST', `/v1/segments/${segmentId}/efforts/${contentSha256}`, {
            efforts: [],
            visibility: 'public',
          }),
      ],
    ];
    for (const [name, call] of widening) {
      expect(await codeOf(await call()), name).toBe('account_unconfirmed');
      expect(await exportedActivity(), name).toMatchObject({
        visibility: 'private',
        mayBeRaced: false,
        raceRouteSha256: null,
      });
    }

    // Read back through the export a device reads.
    expect(await exportedActivity()).toMatchObject({
      visibility: 'private',
      mayBeRaced: false,
      raceRouteSha256: null,
    });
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
