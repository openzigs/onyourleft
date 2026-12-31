// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * What `POST /v1/sealed` needs beyond the accounts and the keys (#1191,
 * ADR 0047 D-9): the HPKE port it opens with, the box's clock, and the
 * durable replay record — over the store, so a restart inside a request's
 * freshness window still refuses it.
 *
 * The order the endpoint checks things in is `routes.ts`'s; this module is
 * the small set of things that order is checked against.
 */

import {
  SEALED_REPLAY_SECONDS,
  toHex,
  type HpkePrimitives,
  type Sha256,
  type XWingRecipientKem,
} from '@onyourleft/domain';

import { instanceHpkePrimitives, instanceXWing } from '../auth/crypto.ts';
import type { Caller } from '../auth/identity.ts';
import type { SqlStore } from '../store/sql-store.ts';
import { SealedVersionCounts } from './version-counts.ts';

/** The `CryptoKey` type, spelt so that this DOM-less program can name it. */
type InstanceCryptoKey = Awaited<ReturnType<typeof crypto.subtle.importKey>>;

export interface Sealed {
  /** The HPKE port: the instance's own, unless a test counts its X25519 calls. */
  readonly primitives: HpkePrimitives<InstanceCryptoKey>;
  /** X-Wing's `Decaps` for a `v: 2` request (#3913): Node's WebCrypto. */
  readonly xwing: Pick<XWingRecipientKem<InstanceCryptoKey>, 'xwingDecapsulate'>;
  /**
   * The operator refuses `v: 1` early (`OYL_INSTANCE_REFUSE_CLASSICAL_SEALING`, ADR
   * 0109 D-7): every `v: 1` request but the probe is `sealed_version_refused`.
   */
  readonly refuseClassical: boolean;
  /** The day's counts of `v: 1` requests and probes by app version (D-7). */
  readonly versions: SealedVersionCounts;
  /**
   * The tripwire (D-5): remember a device key that sealed `v: 2`, and forget
   * those no athlete has held live for {@link HYBRID_DEVICE_UNHELD_KEPT_SECONDS},
   * at most once every {@link HYBRID_DEVICE_PRUNE_PERIOD_SECONDS} (#3950).
   */
  recordHybridDevice(deviceKey: string): Promise<void>;
  /** Whether a device key has sealed `v: 2` here before. */
  sealedHybridBefore(deviceKey: string): Promise<boolean>;
  readonly sha256: Sha256;
  /** The box's clock, Unix seconds. */
  nowSeconds(): number;
  /** Record `enc`: `replayed` when this instance saw it in the last ten minutes. */
  record(enc: Uint8Array): Promise<'recorded' | 'replayed'>;
  /**
   * {@link record}, in this process's memory and no table (#5129, ADR 0128
   * D-2.6): for a route that `leavesNoTrace`, which only reads. A restart
   * forgets it, and a request sent again after one is a read sent again.
   */
  recordInMemory(enc: Uint8Array): Promise<'recorded' | 'replayed'>;
  /** A sealed request the caller's key signed: its `last_used_at` moves (D-8). */
  touch(caller: Caller): Promise<void>;
}

export interface SealedOptions {
  readonly store: Pick<
    SqlStore,
    'recordSealedRequest' | 'touchDeviceKey' | 'recordHybridDevice' | 'sealedHybridBefore'
  >;
  /** Unix milliseconds. */
  readonly now: () => number;
  readonly primitives?: HpkePrimitives<InstanceCryptoKey>;
  /** `OYL_INSTANCE_REFUSE_CLASSICAL_SEALING`: off unless said. */
  readonly refuseClassical?: boolean;
  /** Where the counts are kept: one for the life of the process, so `/metrics` reads them. */
  readonly versions?: SealedVersionCounts;
}

/**
 * How long the tripwire keeps a device key that no athlete holds live (#3935):
 * a key revoked, erased with its account, or never registered (a sign-in or a
 * link that failed). A day, *the author's choice*: a sessionless `v: 2`
 * request that adds its key does so in the same request, so a key still
 * unheld a day later never will be, and a revoked key can sign nothing the
 * tripwire guards. Its row is a device's public key, so it is not kept for
 * nothing; an erasure deletes the athlete's own at once (`eraseAthlete`).
 */
export const HYBRID_DEVICE_UNHELD_KEPT_SECONDS = 86_400;

/**
 * How often the tripwire's record is pruned (#3950): at most once a minute,
 * by the first `v: 2` request after the last prune, not by every one. The
 * prune is a write transaction on the instance's one synchronous `node:sqlite`
 * thread, and throwaway keys signing sessionless `v: 2` requests can send as
 * many as the per-address limit lets them. A key no athlete holds live is
 * therefore forgotten at the first prune after its day is up, up to a minute
 * later, or later still while no `v: 2` request comes. *The author's choice.*
 */
export const HYBRID_DEVICE_PRUNE_PERIOD_SECONDS = 60;

/**
 * How many `enc`s {@link Sealed.recordInMemory} holds at most (#5129): past
 * it the oldest goes early, which lets that one read be sent again and
 * changes nothing. *The author's choice*: some 5 MB.
 */
export const MAXIMUM_REPLAYS_IN_MEMORY = 50_000;

/** SHA-256 over the platform's WebCrypto: what the domain's sealing reads `bodySha256` with. */
export const sha256: Sha256 = async (bytes) =>
  new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array(bytes)));

export function createSealed(options: SealedOptions): Sealed {
  const nowSeconds = (): number => Math.floor(options.now() / 1000);
  /** When this process last asked the store to prune the tripwire's record. */
  let prunedAt: number | undefined;
  /** `enc`s of reads that leave no trace, by when each was seen, the oldest first. */
  const inMemory = new Map<string, number>();
  return {
    primitives: options.primitives ?? instanceHpkePrimitives,
    xwing: instanceXWing,
    refuseClassical: options.refuseClassical === true,
    versions: options.versions ?? new SealedVersionCounts(options.now),
    recordHybridDevice: (deviceKey) => {
      const at = nowSeconds();
      // A clock set back prunes at once rather than waiting for it to catch up.
      if (
        prunedAt !== undefined &&
        at >= prunedAt &&
        at - prunedAt < HYBRID_DEVICE_PRUNE_PERIOD_SECONDS
      ) {
        return options.store.recordHybridDevice(
          deviceKey,
          at,
          at - HYBRID_DEVICE_UNHELD_KEPT_SECONDS,
          false,
        );
      }
      prunedAt = at;
      return options.store.recordHybridDevice(
        deviceKey,
        at,
        at - HYBRID_DEVICE_UNHELD_KEPT_SECONDS,
      );
    },
    sealedHybridBefore: (deviceKey) => options.store.sealedHybridBefore(deviceKey),
    sha256,
    nowSeconds,
    async record(enc) {
      const at = nowSeconds();
      return options.store.recordSealedRequest(
        toHex(await sha256(enc)),
        at,
        at - SEALED_REPLAY_SECONDS,
      );
    },
    async recordInMemory(enc) {
      const at = nowSeconds();
      const digest = toHex(await sha256(enc));
      for (const [held, seen] of inMemory) {
        // Kept in the order they came, so the first one still held ends the pass.
        if (at - seen < SEALED_REPLAY_SECONDS && inMemory.size < MAXIMUM_REPLAYS_IN_MEMORY) break;
        inMemory.delete(held);
      }
      if (inMemory.has(digest)) return 'replayed';
      inMemory.set(digest, at);
      return 'recorded';
    },
    async touch(caller) {
      await options.store.touchDeviceKey(caller.athleteId, caller.deviceKey, nowSeconds());
    },
  };
}
