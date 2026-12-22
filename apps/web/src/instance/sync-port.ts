// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **Syncing this device with its instance, from the app** (#1195): what the
 * Instance screen's sync panel may ask, and the one production implementation
 * of it.
 *
 * `sync.ts` holds every rule of a sync (#776, #881) and names no `fetch`.
 * This module is what calls it: over the SEALED session `instance-port.ts`
 * keeps (`heldSealedSession`, #1192), through `instance-transport.ts` — the
 * one module this client sends instance traffic through (ADR 0036 D-3 (a)).
 * Every sync route is sealed-only (ADR 0047 D-7, the owner's D-14 Q7 ruling,
 * "ships sealed only"), and there is no plaintext fallback anywhere here:
 * a device that cannot seal does not sync.
 *
 * A `*-port.ts` on purpose: `scripts/check-wiring.mjs` watches every method of
 * {@link SyncPort} (WIRE003) and every export of this file (WIRE002), and
 * `late-ports.ts` is the only production code that names {@link createSyncPort}.
 *
 * ## Nothing for a rider with no instance
 *
 * {@link SyncPort.availability} reads this device's storage and nothing else.
 * With no instance account it answers `none`, and the screen draws no control,
 * says nothing and sends nothing (#1195's fourth criterion). Sync runs only
 * when the rider presses it: there is no background sync.
 *
 * ## Nothing without the card
 *
 * A device signed in with only an address holds no pin (#1190), so it cannot
 * seal (D-14 Q1). It is `closed`, with #1190's own "this needs the instance's
 * card" sentence, and {@link SyncPort.sync} refuses with that sentence having
 * sent nothing — not even the keys' read.
 *
 * ## A key is admitted by the rider, never by the instance
 *
 * {@link SyncPort.admitKey} is `sync.ts` §`admitDeviceKey`: the ONE way a key
 * becomes trusted on this device (#898). The screen calls it only after the
 * rider has confirmed, on this device, that the key is theirs; a key the
 * instance lists is only ever a question ({@link SyncReport.keysToConfirm}).
 *
 * ## A request that is not answered is a failure of THAT thing, not the sync
 *
 * The sealed call throws when nothing answers. Inside a sync that would end
 * the whole run with no report, so {@link answeringTransport} turns a thrown
 * request into an answer with no status: `sync.ts` then records that one thing
 * as failed (`no-answer`) and goes on, leaving every local row as it was, and
 * the next sync sends again what this one did not hear an answer for (#901).
 * A manifest that is not answered still stops the run — there is nothing to
 * sync against — and says so.
 *
 * Every sentence here is the wording the owner approved on 2026-10-09 (#1195).
 */

import { isHexOfLength, toHex, unixSeconds } from '@onyourleft/domain';
import type { ActivityId, ActivityStore, AthleteId } from '@onyourleft/store';
import { webCryptoSha256, webCryptoVerifier } from '@onyourleft/store';

import { heldInstanceSession, heldSealedSession, type SealingDependencies } from './instance-port';
import type { ZoneSweep } from './leaderboard-port';
import { HEALTH_DATA_CONSENT_VERSION } from '../privacy/health-data-consent';
import { sealedRouteGate } from './instance-pin';
import { readInstanceAccount } from './sign-in';
import {
  admitDeviceKey,
  athleteKeysFrom,
  InstanceSyncError,
  sealedSyncTransport,
  syncWithInstance,
  type SyncReport,
  type SyncStore,
  type SyncTransport,
} from './sync';

/** What a sync and an admission need of the local store. */
export type SyncPortStore = SyncStore & Pick<ActivityStore, 'putTrustedDeviceKey'>;

export interface SyncPortDependencies extends SealingDependencies {
  /** The local store, asked for at each use: `localStore()` in `main.tsx`, handed to `late-ports.ts`. */
  readonly store: () => SyncPortStore;
  readonly athleteId: AthleteId;
  /** The zone a pulled ride is imported in when its record names none it can use. */
  readonly timeZone: string;
  /**
   * A ride's summary body (#835) — `ride-analysis/ride-summary.ts`
   * §`rideSummaryOf`, bound ONCE for the port's life, so its cache pays.
   */
  readonly rideSummary: (activityId: ActivityId) => Promise<string | undefined>;
  /** A new document's id, for a conflict copy (#924). */
  readonly newDocumentId: () => string;
  /**
   * The route a ride is offered to be raced on, or `null` (#331) —
   * `detail/race-consent.ts` §`raceRouteOf`, bound in `late-ports.ts`.
   */
  readonly raceRoute: (activityId: ActivityId) => Promise<string | null>;
  /**
   * Run after every sync that ran (#4283): the leaderboard port's
   * `sweepZones`, bound in `late-ports.ts`, so what a zone added since now
   * covers comes off the instance on the next sync. What it came to is not
   * the sync's: a sweep that fails is tried again on the next one. Since
   * #4470 it runs AFTER the sync has reported ({@link SyncOutcome}'s `swept`),
   * one sweep at a time, with at most one waiting behind it: the syncs while
   * one waits share it. Since #4472 it also runs after a sync the instance
   * refused, where that is safe ({@link SyncOutcome}).
   */
  readonly afterSync?: () => Promise<ZoneSweep | undefined>;
}

/** Whether this device may sync now, read from this device alone. */
export type SyncAvailability =
  /** No instance on this device: no control, no sentence, no request. */
  | { readonly kind: 'none' }
  /** Signed in, and sync cannot be sealed: the sentence that says why, and no control. */
  | { readonly kind: 'closed'; readonly text: string }
  /** Signed in with a card: the control is offered. */
  | { readonly kind: 'offered' };

export type SyncOutcome =
  | {
      readonly kind: 'synced';
      readonly report: SyncReport;
      /**
       * #4470: the zone sweep this sync started, which runs after the sync
       * has reported, so a sync's time does not grow with the instance's size.
       * `undefined` when it could not ask the instance, or failed; absent with
       * no sweep to run.
       */
      readonly swept?: Promise<ZoneSweep | undefined>;
    }
  | {
      readonly kind: 'refused';
      readonly text: string;
      /**
       * #4472: the zone sweep, run after a sync the instance answered and
       * refused, where that is safe: the session is held and signed in, and
       * the sweep's reads and withdrawals each stand alone. Absent when the
       * instance did not answer, no longer accepts the sign-in, asked this
       * device to slow down or is failing ({@link NO_SWEEP_AFTER}), or the
       * sync failed on this device.
       */
      readonly swept?: Promise<ZoneSweep | undefined>;
    };

/**
 * #4472: the refusals after which no zone sweep is sent. `rate_limited` (429)
 * asked this device for fewer requests, and `internal`, `unavailable` and
 * `unknown` (a 5xx, or an answer with no error body) say the instance is
 * failing: a sweep would add requests to an instance that cannot take them,
 * and would most likely fail with nothing new to tell the rider. The next sync
 * sweeps again.
 */
const NO_SWEEP_AFTER: ReadonlySet<string> = new Set([
  'rate_limited',
  'internal',
  'unavailable',
  'unknown',
]);

export type AdmitOutcome =
  { readonly kind: 'admitted' } | { readonly kind: 'refused'; readonly text: string };

/**
 * Whether the account holds the consent to health data (#3974), from
 * `GET /v1/auth/account`: `unknown` when it could not be read.
 */
export type HealthDataConsentState = 'given' | 'missing' | 'unknown';

export type HealthDataConsentOutcome =
  { readonly kind: 'given' } | { readonly kind: 'refused'; readonly text: string };

/** What the sync panel may ask. */
export interface SyncPort {
  /** Whether to draw a sync control at all — from this device's storage, sending nothing. */
  availability(): SyncAvailability;
  /** One sync, sealed, when the rider presses for it. A second press while one runs joins it. */
  sync(): Promise<SyncOutcome>;
  /**
   * Trust another of the rider's device keys on THIS device (#898). Called by
   * the screen only after the rider confirmed it; never from what an instance said.
   */
  admitKey(publicKey: string): Promise<AdmitOutcome>;
  /**
   * Whether the account holds the consent to health data (#3974), sealed:
   * asked only after the instance held a sync (`account_unconfirmed`), so the
   * panel names the consent only when it is what is missing.
   */
  healthDataConsent(): Promise<HealthDataConsentState>;
  /**
   * Give the consent to health data after sign-up (#3974, ADR 0105 D-4.5),
   * sealed, in the wording the panel showed: called only from the rider's
   * own press of the panel's consent control.
   */
  consentToHealthData(): Promise<HealthDataConsentOutcome>;
}

/**
 * What the rider is told when a sync could not run.
 */
export const SYNC_REFUSAL_TEXT = {
  'no-answer':
    'The instance did not answer, so nothing was synced. Nothing on this device was changed. ' +
    'Try again when it is running and this device is online.',
  'signed-out':
    'The instance no longer accepts this device’s sign-in, so nothing was synced. Disconnect ' +
    'and connect again.',
  other: 'The instance refused to sync, so nothing was synced. Nothing on this device was changed.',
  'not-a-key': 'That is not a device key this app can trust.',
  /** #3974: the consent to health data was not recorded. Owner-approved 2026-12-12 (#4308). */
  'consent-not-given':
    'The instance did not record your consent, so it still keeps nothing you sync. Try again ' +
    'when it is running and this device is online.',
} as const;

/** A key, shortened to what a rider can compare by eye — as the Instance screen shows it. */
export function keyFingerprint(publicKey: string): string {
  return `${publicKey.slice(0, 8)}…${publicKey.slice(-8)}`;
}

/** The answer a request that threw is turned into: no status, and `no-answer`. */
const NO_ANSWER = { status: 0, body: { error: { code: 'no-answer' } } } as const;

/**
 * `transport` with every request that throws turned into an answer with no
 * status (the module header): a failure of that one thing, which `sync.ts`
 * records and the next sync sends again.
 */
export function answeringTransport(transport: SyncTransport): SyncTransport {
  return {
    json: async (method, path, body) => {
      try {
        return await transport.json(method, path, body);
      } catch {
        return NO_ANSWER;
      }
    },
    bytes: async (path) => {
      try {
        return await transport.bytes(path);
      } catch {
        return { status: 0, bytes: new Uint8Array(0) };
      }
    },
  };
}

/** The production {@link SyncPort}: `late-ports.ts` builds it, and nothing else in the client. */
export function createSyncPort(dependencies: SyncPortDependencies): SyncPort {
  const session = heldSealedSession(dependencies);
  const now = (): number => (dependencies.now ?? (() => Date.now()))();
  let running: Promise<SyncOutcome> | undefined;
  /**
   * #4470: the last sweep started, so the next waits for it: one sweep at a
   * time, each asking the instance one request at a time.
   */
  let sweeping: Promise<unknown> = Promise.resolve();
  /**
   * The sweep waiting behind the running one, until it starts. A sync while
   * one waits shares it rather than queueing another: a sweep reads the zones
   * and the list when it starts, so the waiting one already answers for that
   * sync, and syncs during a long sweep queue one full list read, not one each.
   */
  let waiting: Promise<ZoneSweep | undefined> | undefined;

  /** Start `afterSync` once the sweep before it is done; a failure of it is not the sync's. */
  const sweepAfter = (
    afterSync: () => Promise<ZoneSweep | undefined>,
  ): Promise<ZoneSweep | undefined> => {
    if (waiting !== undefined) return waiting;
    const swept = sweeping
      .then(() => {
        waiting = undefined;
        return afterSync();
      })
      .catch(() => undefined);
    waiting = swept;
    sweeping = swept;
    return swept;
  };

  const run = async (): Promise<SyncOutcome> => {
    const held = await session();
    if (held.kind === 'closed') return { kind: 'refused', text: held.text };
    const sealed = answeringTransport(sealedSyncTransport(held.sealed, held.token));
    const store = dependencies.store();
    try {
      const report = await syncWithInstance({
        sealed,
        store,
        athleteId: dependencies.athleteId,
        signingKey: dependencies.signingKey,
        sha256: dependencies.sha256 ?? webCryptoSha256,
        verifier: dependencies.verifier ?? webCryptoVerifier,
        now: () => unixSeconds(Math.floor(now() / 1000)),
        timeZone: dependencies.timeZone,
        rideSummary: dependencies.rideSummary,
        athleteKeys: () => athleteKeysFrom(sealed),
        newDocumentId: dependencies.newDocumentId,
        raceRoute: dependencies.raceRoute,
        // A workout a sync replaced is marked here, for the Ride screen.
        storage: dependencies.storage,
      });
      const { afterSync } = dependencies;
      return afterSync === undefined
        ? { kind: 'synced', report }
        : { kind: 'synced', report, swept: sweepAfter(afterSync) };
    } catch (error) {
      if (error instanceof InstanceSyncError) {
        if (error.code === 'no-answer')
          return { kind: 'refused', text: SYNC_REFUSAL_TEXT['no-answer'] };
        if (error.code === 'unauthenticated') {
          return { kind: 'refused', text: SYNC_REFUSAL_TEXT['signed-out'] };
        }
        // #4472: the instance answered, and this device is still signed in to
        // it, so what a zone now covers is still taken off — unless it asked
        // for fewer requests or is failing ({@link NO_SWEEP_AFTER}).
        const { afterSync } = dependencies;
        if (afterSync !== undefined && !NO_SWEEP_AFTER.has(error.code)) {
          return { kind: 'refused', text: SYNC_REFUSAL_TEXT.other, swept: sweepAfter(afterSync) };
        }
      }
      return { kind: 'refused', text: SYNC_REFUSAL_TEXT.other };
    }
  };

  return {
    availability: () => {
      const account = readInstanceAccount(dependencies.storage);
      // No instance, or no sign-in held for it: nothing at all (#1195).
      if (account === undefined || heldInstanceSession(dependencies.storage) === undefined) {
        return { kind: 'none' };
      }
      const gate = sealedRouteGate(account, dependencies.loadedFrom);
      return gate.kind === 'open' ? { kind: 'offered' } : { kind: 'closed', text: gate.text };
    },
    sync: () => {
      running ??= run().finally(() => {
        running = undefined;
      });
      return running;
    },
    healthDataConsent: async () => {
      try {
        const held = await session();
        if (held.kind === 'closed') return 'unknown';
        const answer = await held.sealed.call('GET', '/v1/auth/account', { token: held.token });
        if (answer.status !== 200) return 'unknown';
        const at = (answer.body as { healthDataConsentedAt?: unknown } | null)
          ?.healthDataConsentedAt;
        return typeof at === 'number' ? 'given' : at === null ? 'missing' : 'unknown';
      } catch {
        return 'unknown';
      }
    },
    consentToHealthData: async () => {
      const refused = { kind: 'refused', text: SYNC_REFUSAL_TEXT['consent-not-given'] } as const;
      try {
        const held = await session();
        if (held.kind === 'closed') return { kind: 'refused', text: held.text };
        const answer = await held.sealed.call('POST', '/v1/auth/health-data-consent', {
          token: held.token,
          body: {
            consentsToHealthData: true,
            healthDataConsentVersion: HEALTH_DATA_CONSENT_VERSION,
          },
        });
        if (answer.status === 401)
          return { kind: 'refused', text: SYNC_REFUSAL_TEXT['signed-out'] };
        // Read back from the instance's answer: a 200 that holds no date is not a consent.
        const at = (answer.body as { healthDataConsentedAt?: unknown } | null)
          ?.healthDataConsentedAt;
        return answer.status === 200 && typeof at === 'number' ? { kind: 'given' } : refused;
      } catch {
        return refused;
      }
    },
    admitKey: async (publicKey) => {
      if (!isHexOfLength(publicKey, 32)) {
        return { kind: 'refused', text: SYNC_REFUSAL_TEXT['not-a-key'] };
      }
      // Never this device's own: it is always trusted, and is not a question.
      if (publicKey === toHex((await dependencies.signingKey()).publicKey)) {
        return { kind: 'admitted' };
      }
      await admitDeviceKey(
        dependencies.store(),
        dependencies.athleteId,
        publicKey,
        unixSeconds(Math.floor(now() / 1000)),
      );
      return { kind: 'admitted' };
    },
  };
}
