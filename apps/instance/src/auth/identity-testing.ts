// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * What the identity tests share: a device that holds a real, non-extractable
 * Ed25519 key and signs statements with it, and an instance with a real store
 * behind the real listener and a clock the test moves.
 *
 * Test support, never shipped: nothing under `src/` but a test imports it.
 */

import { webcrypto } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, stat, statfs, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createAdmin, type Admin, type AdminLimits } from '../admin/admin.ts';
import { adminHostName } from '../admin/host.ts';

import {
  decodeFrame,
  openSealedRequest,
  parseSealedEnvelope,
  sealedReplyWriter,
  unpad,
  utf8Encode,
  SEALED_PATH,
  AUTH_PURPOSE,
  deviceStatementBytes,
  fromHex,
  SIGNATURE_ALGORITHM,
  toHex,
  type DevicePurpose,
  type SigningKey,
} from '@onyourleft/domain';

import {
  createAnalysisJobs,
  type AnalysisJobs,
  type AnalysisJobsOptions,
} from '../analysis/jobs.ts';
import { importSecretKey, jobHostedKeyState, ownHostedKeyState } from '../analysis/hosted-key.ts';
import { createHostedSettings } from '../analysis/hosted-settings.ts';
import { createHostedAllowance, type HostedAllowanceOptions } from '../analysis/allowance.ts';
import { hostedBehindMasking, readMaskingGuard } from '../analysis/hosted.ts';
import { forgetMaskingOnRefusal } from '../analysis/masking-item.ts';
import { createLocalModel } from '../analysis/model.ts';
import { createTactics, type Tactics, type TacticsOptions } from '../analysis/tactics.ts';
import { createRaceHold } from '../analysis/tactics-hold.ts';
import { hostedForPictures } from '../camera/hosted-pictures.ts';
import type { PictureConnection } from '../camera/picture-model.ts';
import { createSidePose } from '../camera/side-pose.ts';
import { createMemoryBlobStore, type MemoryBlobs } from '../blob/memory-blob-store.ts';
import type { BlobStore } from '../blob/blob-store.ts';
import type { Config } from '../config.ts';
import { startTestInstance, testConfig, type TestInstance } from '../instance-testing.ts';
import type { Resolver } from '../history/address.ts';
import type { Embedder } from '../history/embedder.ts';
import { createHistory, type History } from '../history/history.ts';
import { scriptedEmbedder } from '../history/history-testing.ts';
import { createEventAdmissions, type EventAdmissions } from '../events/admissions.ts';
import { createEvents } from '../events/events.ts';
import type { MayTakePart } from '../events/participation.ts';
import { createSegments, type Segments } from '../segments/segments.ts';
import { createSync, type Sync } from '../sync/sync.ts';
import { openSqlStore } from '../store/open-sql-store.ts';
import { openUnsyncedSqlStore } from '../store/testing/index.ts';
import type { SqlStore } from '../store/sql-store.ts';
import type { InstanceProbes } from '../route-kit.ts';
import { createRooms, type RoomLimits, type Rooms } from '../rooms/rooms.ts';
import type { RoomVoice } from '../voice/room-voice.ts';
import { NO_LEGAL_SETTINGS } from '../legal.ts';
import { createInstanceKeys, type InstanceKeys } from '../keys/instance-keys.ts';
import { secretBytes } from '../keys/instance-keys-testing.ts';
import type { Route } from '../route-kit.ts';
import { instanceHpkePrimitives } from './crypto.ts';
import { createRecentProblems } from '../log.ts';
import { createOperate, type OperateRoomSources } from '../operate/operate.ts';
import { diskSpace, keysState, tunnelReadiness, type StatusSources } from '../operate/status.ts';
import { createSealed, sha256, type Sealed } from '../sealed/sealed.ts';
import { currentHybridKey, sealFor } from '../sealed/sealed-testing.ts';
import { mainListenerServesAdmin, matchPath } from '../handler.ts';
import { ROUTES } from '../routes.ts';
import {
  createIdentity,
  DEFAULT_LIMITS,
  type Identity,
  type IdentityOptions,
  type RecoveryMailer,
} from './identity.ts';
import type { SecretFromFile } from '../setup/secrets.ts';
import { createRouting } from '../routing/routing.ts';
import type { RoutingEngine } from '../routing/valhalla.ts';
import { createRateLimiters, type RateLimit } from './rate-limit.ts';

/** The origin every test instance states. */
export const TEST_ORIGIN = 'https://ride.example';

/** The name a test's admin listener is served at (#5122, ADR 0130 D-2.9). */
export const TEST_ADMIN_LABEL = 'oyl-test1234';
export const TEST_ADMIN_HOST = adminHostName(TEST_ADMIN_LABEL);

/** A device: a key that cannot leave it, and a way to sign a statement with it. */
export interface TestDevice {
  readonly publicKey: string;
  sign(bytes: Uint8Array): Promise<string>;
  /** The same key as `@onyourleft/domain`'s signing seam, to sign an activity record with. */
  readonly signingKey: SigningKey;
  /** A signed statement for `nonce`, ready to post. */
  statement(
    nonce: string,
    overrides?: { purpose?: string; instanceOrigin?: string; issuedAt?: number },
  ): Promise<Record<string, string | number>>;
}

/**
 * Every test device made in this process, by public key (#1192): a sealed
 * request with no session is signed by the key its statement names, so the
 * world finds that device here whatever the test did with it before.
 */
const EVERY_DEVICE = new Map<string, TestDevice>();

export async function testDevice(): Promise<TestDevice> {
  // Not extractable: the private half cannot leave this object, as on a device.
  const pair = (await webcrypto.subtle.generateKey({ name: 'Ed25519' }, false, [
    'sign',
    'verify',
  ])) as unknown as webcrypto.CryptoKeyPair;
  const publicKey = toHex(new Uint8Array(await webcrypto.subtle.exportKey('raw', pair.publicKey)));
  const sign = async (bytes: Uint8Array): Promise<string> =>
    toHex(
      new Uint8Array(
        await webcrypto.subtle.sign({ name: 'Ed25519' }, pair.privateKey, new Uint8Array(bytes)),
      ),
    );
  const device: TestDevice = {
    publicKey,
    sign,
    signingKey: {
      algorithm: SIGNATURE_ALGORITHM,
      publicKey: fromHex(publicKey, 'the public key'),
      sign: async (message) => fromHex(await sign(message), 'the signature'),
    },
    statement: async (nonce, overrides = {}) => {
      const signed = {
        purpose: (overrides.purpose ?? AUTH_PURPOSE) as DevicePurpose,
        instanceOrigin: overrides.instanceOrigin ?? TEST_ORIGIN,
        nonce,
        publicKey,
        issuedAt: overrides.issuedAt ?? 1_790_000_000,
      };
      return { ...signed, signature: await sign(deviceStatementBytes(signed)) };
    },
  };
  EVERY_DEVICE.set(publicKey, device);
  return device;
}

/** A clock a test moves by hand. Unix milliseconds. */
export interface TestClock {
  ms: number;
}

export interface IdentityInstance {
  readonly instance: TestInstance;
  readonly url: string;
  readonly identity: Identity;
  readonly clock: TestClock;
  /** Who a *Join* let in to an event's room (#5130): what `instance.ts` tells of each socket. */
  readonly eventAdmissions: EventAdmissions;
  /** The database file. */
  readonly path: string;
  /**
   * Mail a recovery code would have sent, when email recovery is on — with
   * the subject and body the instance wrote (#1194).
   */
  readonly mail: { address: string; token: string; subject: string; text: string }[];
  /** Mail a code confirming a recovery address would have sent (#865, #1194). */
  readonly confirmations: { address: string; token: string; subject: string; text: string }[];
  /** Notices of recovery the instance would have sent (#3743). */
  readonly notices: { address: string; subject: string; text: string }[];
  /**
   * POST or GET a JSON body; answers the status and the parsed body.
   *
   * ⚠️ **A sealed route is called SEALED** (#1192): a route the table marks
   * `sealed: 'only'`, and `POST /v1/auth/session`, go inside
   * `POST /v1/sealed`, signed by the device the session belongs to (or, with
   * no session, the device whose key the statement names), and the answer is
   * the INNER status and body, opened. That is how #772's and #773's tests
   * moved to the sealed path rather than being deleted. `plain: true` sends
   * it in plaintext instead, which is how a test asks what the edge could do.
   * `signer` names the device that signs, or `null` for none.
   */
  call(
    method: string,
    path: string,
    options?: {
      body?: unknown;
      token?: string;
      headers?: Record<string, string>;
      plain?: boolean;
      signer?: TestDevice | null;
    },
  ): Promise<{ status: number; body: unknown }>;
  /**
   * {@link call}'s request as a `Response` — sealed exactly as `call` seals it,
   * and opened: the INNER status, content type and bytes, under the outer
   * response's headers. `body` may be bytes, sent as they are.
   */
  request(
    method: string,
    path: string,
    options?: {
      body?: unknown;
      token?: string;
      headers?: Record<string, string>;
      plain?: boolean;
      signer?: TestDevice | null;
    },
  ): Promise<Response>;
  /** Remember `device` as the holder of `token`, for a session a test made some other way. */
  holds(device: TestDevice, token: string): void;
  /**
   * A handler that answers AS THIS INSTANCE every sealed request whose inner
   * path is `path` with `answer()` — a 200 sealed back under the request's own
   * context, anything else as it is, as a proxy's page would be — and hands
   * everything else to the real handler (#1192). For a client's test of an
   * answer only the instance could now give: since every moderator and sync
   * route is sealed, nobody on the way can write one. With `sealed` (#4473),
   * an answer of any status is sealed back, as the instance itself answers.
   */
  answeringAs(
    path: string,
    answer: () => Response,
    options?: { readonly sealed?: boolean },
  ): (request: Request) => Promise<Response>;
  /** Challenge, sign, sign in: the session the device gets. */
  signIn(
    device: TestDevice,
    extra?: Record<string, unknown>,
  ): Promise<{ status: number; body: Record<string, unknown> }>;
  /** A nonce issued to `device`. */
  nonceFor(device: TestDevice): Promise<string>;
  /**
   * Every byte of the database as it is on disk — the file, its write-ahead
   * log and its shared-memory index — as Latin-1, so any ASCII secret written
   * anywhere in them is found by a substring search.
   */
  databaseBytes(): Promise<string>;
  /** Sync's blobs, as the memory blob store keeps them: the object store, read directly. */
  readonly blobs: MemoryBlobs;
  readonly sync: Sync;
  /** Published segments and their boards (#68), over the same store. */
  readonly segments: Segments;
  /** The history index over the same store (#835): sync schedules a catch-up after each item. */
  readonly history: History;
  /** Riders' rooms (#784, #785), over the same store. */
  readonly rooms: Rooms;
  /** Rooms' routes, as the memory blob store keeps them: a store of their own, not sync's. */
  readonly roomRoutes: MemoryBlobs;
  /**
   * The instance's own keys (#1189), made with a test secret before the
   * listener starts, so `/v1/sealed` has an encryption key to open with (#1191).
   */
  readonly instanceKeys: InstanceKeys;
  /** `/v1/sealed`'s replay record, clock and HPKE port (#1191). */
  readonly sealed: Sealed;
  /** The analysis jobs, when the world was given an engine (#1095). */
  readonly analysis: AnalysisJobs | undefined;
  /** Model-chosen bot tactics (#2709), over the world's store and clock. */
  readonly tactics: Tactics;
  /** The admin pages (#2641), when the world was given them. */
  readonly admin: Admin | undefined;
  /** A second, fresh store on the same file — a read the instance's store did not serve. */
  freshRead<T>(read: (store: SqlStore) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

/** The one {@link migratedDatabase} of this test process. */
let migrated: Promise<Uint8Array> | undefined;

/**
 * The bytes of a database file migrated to the latest schema ONCE per test
 * process, which each world's file starts as (#3943). A world used to run
 * every migration on an empty file, each its own committed transaction, and a
 * suite that starts a world per case spent more of its time on that than on
 * the case. The copy is the same schema: the world's own `openSqlStore` still
 * runs the migrator over it, finds nothing left to apply, and would apply
 * anything that were. The migrations themselves are `migrations.test.ts`'s,
 * from an empty file.
 *
 * Held in memory, and its file removed at once: a test process is ended
 * without running its `exit` listeners, so a file kept for the next world
 * would be left in the temporary directory by every one.
 */
export function migratedDatabase(): Promise<Uint8Array> {
  migrated ??= (async () => {
    const directory = await mkdtemp(join(tmpdir(), 'oyl-instance-migrated-'));
    try {
      const path = join(directory, 'migrated.sqlite');
      await (await openSqlStore(path)).close();
      // The last connection's close checkpoints the write-ahead log into the
      // file and removes it; the file alone would miss what the log held.
      if (existsSync(`${path}-wal`)) throw new Error('the migrated database kept its log');
      return new Uint8Array(await readFile(path));
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  })();
  return migrated;
}

export async function startIdentityInstance(
  options: Partial<Omit<IdentityOptions, 'store' | 'origin' | 'now' | 'emailRecovery'>> & {
    /**
     * `'failing'`: email recovery on, with a mail transport that rejects every
     * send. A function: on, with the mailer it makes over the world's store —
     * the real SMTP mailer at a test's fake server (#3734).
     */
    emailRecovery?: boolean | 'failing' | ((store: SqlStore) => RecoveryMailer);
    /**
     * What the identity sees in place of the real store — for putting a
     * check-then-write race in a known order, which two concurrent calls in
     * one process do not reliably produce.
     */
    storeSeenBy?: (store: SqlStore) => SqlStore;
    /** What sync sees in place of the real store — to fail a write after the blob landed (#37). */
    syncStoreSeenBy?: (store: SqlStore) => SqlStore;
    /** What sync sees in place of the memory blob store over {@link IdentityInstance.blobs}. */
    blobStoreSeenBy?: (blobs: BlobStore) => BlobStore;
    /** What the rooms see in place of the memory blob store over {@link IdentityInstance.roomRoutes} (#948). */
    roomRoutesSeenBy?: (routes: BlobStore) => BlobStore;
    /** The largest request body, in bytes. 16 KiB unless a test needs files. */
    bodyLimitBytes?: number;
    /**
     * Run every migration on this world's own empty file, at the wall clock
     * of its start, rather than copy {@link migratedDatabase} (#3943): for a
     * test of what migrating writes into the file, the ledger's stamps.
     */
    migrateHere?: boolean;
    /**
     * #4485: the world's store, and each {@link IdentityInstance.freshRead}'s,
     * on connections whose commits are not synced to the disk
     * (`openUnsyncedSqlStore`): for a case that sets up, or sends, hundreds of
     * writes, each its own transaction.
     */
    unsynced?: boolean;
    /** What `/ready`, `/metrics` and a room's start answer (#780). */
    probes?: InstanceProbes;
    /**
     * The history index's embedding model (#835): a scripted one unless a
     * test hands its own, or `null` for an instance with the index off.
     */
    embedder?: Embedder | null;
    /** The listener's configuration, over the test defaults — an instance name, say (#777). */
    config?: Partial<Config>;
    /**
     * The instance's origin is the listener's own `http://127.0.0.1:<port>`
     * rather than {@link TEST_ORIGIN}, so a real browser that reached it by
     * that address can sign for it (#777's browser gate).
     */
    originIsTheListener?: boolean;
    /** The rooms' rate limits (#784): the defaults unless a test of them sets its own. */
    roomLimits?: RoomLimits;
    /** A new room code each call — `code.ts`'s unless a test needs a known one. */
    roomCode?: () => string;
    /** `/v1/sealed`'s HPKE port: the instance's own unless a test counts its calls (#1191). */
    sealedPrimitives?: Sealed['primitives'];
    /** `OYL_INSTANCE_REFUSE_CLASSICAL_SEALING` (#3913): off unless a test turns it on. */
    refuseClassical?: boolean;
    /** The route table: the production one unless a test adds a route of its own (#1191). */
    routes?: readonly Route[];
    /**
     * An instance with no `OYL_INSTANCE_SECRET_KEY` (#1192, ADR 0047 D-7): it
     * holds no keys, so it has no sealed routes, and `call` sends every route
     * in plaintext.
     */
    keyless?: boolean;
    /**
     * Where the world's clock starts, Unix milliseconds — 2026-09-21 unless a
     * test says otherwise. A real browser judges the instance's key statements
     * by its own clock (#1190), so a browser gate that seals (#1192) starts the
     * world at `Date.now()`.
     */
    startsAt?: number;
    /**
     * Analysis jobs (#1095), built over the world's own store and clock by
     * this function — a test hands the engine and whatever else it sets.
     */
    analysis?: Omit<AnalysisJobsOptions, 'store' | 'now' | 'limiters'>;
    /**
     * The hosted allowance (#3513), built over the world's own store and clock
     * as `instance.ts` builds it, and handed to the jobs and the hosted
     * settings both. Absent, nothing is metered.
     */
    allowance?: Omit<HostedAllowanceOptions, 'store' | 'now'>;
    /**
     * Share mode (#3512): the operator's key offered to other riders, for the
     * hosted settings' status and test question, as `instance.ts` builds it.
     */
    shareModelKey?: boolean;
    /**
     * The side camera's pictures (#1106): the local picture model, and the
     * `fetch` a hosted one is reached through. The hosted key is the world's
     * own store's, opened with the world's secret, as a running instance's is.
     */
    pictures?: { local?: PictureConnection; hostedFetch?: typeof globalThis.fetch };
    /**
     * The route planner's routing (#2008): the engine its two routes ask —
     * `routing/valhalla-testing.ts`'s fake Valhalla, usually — and a route
     * allowance of a test's own. Absent: no engine, every request `routing_off`.
     */
    routing?: { engine?: RoutingEngine; routeLimit?: RateLimit };
    /**
     * Model-chosen lap-race bot tactics (#2709), over the world's store and
     * clock, sharing one model slot with {@link analysis}'s jobs as
     * `instance.ts` builds them. Absent: no local model is offered, no name
     * resolves and nothing is reached.
     */
    tactics?: Partial<
      Pick<
        TacticsOptions,
        | 'local'
        | 'fetch'
        | 'resolve'
        | 'hold'
        | 'decisions'
        | 'answerWaitMs'
        | 'warmUpWaitMs'
        | 'logCall'
        | 'hosted'
        | 'callId'
      >
    >;
    /**
     * The `fetch` a hosted TEXT model is reached through (#1251's test
     * question), behind the world's own store's consent, key and masking item
     * as a running instance's is. Absent, a hosted request reaches nothing.
     */
    hostedFetch?: typeof globalThis.fetch;
    /** What `/metrics` would count of each response. */
    observe?: (route: string | null, status: number, code: string | undefined) => void;
    /** The rooms' Discord voice (#874), as `instance.ts` hands it to them: none unless a test's. */
    voice?: RoomVoice;
    /** How often one account may read events (#5129): the product's own unless a test's. */
    eventReads?: RateLimit;
    /** Who may take part in an event (#5129): everybody, as `instance.ts` leaves it, unless a test's. */
    mayTakePart?: MayTakePart;
    /** Whether the instance runs as many rooms as it may (#3749), for an event's *Join* (#5130). */
    eventRoomsFull?: () => boolean;
    /** A handler handed no Operate area (#2602), for the `unavailable` it answers then. */
    withoutOperate?: boolean;
    /**
     * What the owner's Rooms reads from the room workers and ends through
     * (#2612), as `instance.ts` hands it the router; the world's own rooms
     * and names are used beside it. Absent, the Rooms routes answer
     * `unavailable`, as on an adapter with no router.
     */
    operateRooms?: Pick<OperateRoomSources, 'live' | 'end'>;
    /**
     * Where a name resolves to, for the Operate area's analysis settings
     * (#2609): a save checks it. Absent, a name looked up is a failed lookup.
     */
    resolve?: Resolver;
    /**
     * What the owner's Status reads beyond the store (#2604), over the
     * defaults: the world's clock from its start, the real disk under the
     * world's directory, no tunnel address, and the world's own keys.
     */
    operateStatus?: Partial<StatusSources>;
    /**
     * The instance's own admin pages (#2641), over the world's store, clock
     * and accounts, as `instance.ts` mounts them when `OYL_INSTANCE_ADMIN_PAGES`
     * is on: the owner is the world's `moderators.owner`.
     */
    admin?: {
      readonly limits?: AdminLimits;
      /** What the admin layer sees in place of the real store — a spy on its lookups. */
      readonly storeSeenBy?: (store: SqlStore) => SqlStore;
      /** The loopback listener's port (#2643): its origin is `http://<TEST_ADMIN_HOST>:<port>`. */
      readonly loopbackPort?: number;
      /** `OYL_INSTANCE_ADMIN_ADDRESSES` (#2643). */
      readonly addresses?: readonly string[];
      /** The secrets read from the secrets folder (#2781): the emergency kit's. */
      readonly kitSecrets?: readonly SecretFromFile[];
    };
  } = {},
): Promise<IdentityInstance> {
  const directory = await mkdtemp(join(tmpdir(), 'oyl-instance-identity-'));
  const path = join(directory, 'instance.sqlite');
  const mail: { address: string; token: string; subject: string; text: string }[] = [];
  const confirmations: { address: string; token: string; subject: string; text: string }[] = [];
  const notices: { address: string; subject: string; text: string }[] = [];
  const {
    migrateHere,
    unsynced = false,
    emailRecovery,
    storeSeenBy,
    probes,
    syncStoreSeenBy,
    blobStoreSeenBy,
    roomRoutesSeenBy,
    bodyLimitBytes,
    embedder,
    config,
    originIsTheListener,
    roomLimits,
    roomCode,
    sealedPrimitives,
    refuseClassical,
    routes,
    keyless,
    startsAt,
    analysis,
    allowance: allowanceOptions,
    shareModelKey,
    pictures,
    routing: routingOptions,
    tactics: tacticsOptions,
    hostedFetch,
    observe,
    voice,
    withoutOperate,
    operateRooms,
    operateStatus,
    resolve,
    admin: adminOptions,
    eventReads,
    mayTakePart,
    eventRoomsFull,
    ...rest
  } = options;
  if (migrateHere !== true) await writeFile(path, await migratedDatabase());
  const openStore = unsynced ? openUnsyncedSqlStore : openSqlStore;
  const store = await openStore(path);
  // #5122: a name every test knows, where an instance draws its own.
  if (adminOptions !== undefined) await store.keepAdminHost(TEST_ADMIN_LABEL, 0);
  const clock: TestClock = { ms: startsAt ?? 1_790_000_000_000 };
  /** The problem lines the handler's sink keeps (#2614), stamped by the world's clock. */
  const problems = createRecentProblems(() => clock.ms);
  // #5130: the one book the ticket route and *Join* share, as `instance.ts` has it.
  const eventAdmissions = createEventAdmissions(() => clock.ms);
  const identityFor = (origin: string): Identity =>
    createIdentity({
      eventAdmits: (athleteId, eventId) => eventAdmissions.holds(athleteId, eventId),
      // The identity tests predate registration modes (#775) and register
      // riders as they sign in; a test of a mode names it. The default an
      // instance really starts with is `approval`, asserted in registration.test.ts.
      registration: 'open',
      // Every test rider signs in from one loopback address, so the per-address
      // registration limit (#775) would be what these tests measured. A test of
      // that limit sets it.
      // And since #1192 every test of a sealed route is a sealed request, so
      // the sealed limits are not what these tests measured either.
      // And one athlete's daily count of addresses given (the Fable review of
      // #3769) would be what the hourly confirmation tests measured. A test
      // of it sets it; a test's own `limits` replaces every one of these.
      limits: {
        ...DEFAULT_LIMITS,
        registrationPerAddress: { limit: 10_000, windowMs: 60_000 },
        sealedPerSession: { limit: 10_000, windowMs: 60_000 },
        sessionlessSealedPerAddress: { limit: 10_000, windowMs: 60_000 },
        confirmationRequestsPerAthletePerDay: 10_000,
      },
      ...rest,
      store: storeSeenBy === undefined ? store : storeSeenBy(store),
      origin,
      now: () => clock.ms,
      ...(typeof emailRecovery === 'function' ? { emailRecovery: emailRecovery(store) } : {}),
      ...(emailRecovery === true || emailRecovery === 'failing'
        ? {
            emailRecovery: {
              send: (address, token, written) => {
                if (emailRecovery === 'failing') return Promise.reject(new Error('no mail'));
                mail.push({ address, token, ...written });
                return Promise.resolve();
              },
              confirm: (address, token, written) => {
                if (emailRecovery === 'failing') return Promise.reject(new Error('no mail'));
                confirmations.push({ address, token, ...written });
                return Promise.resolve();
              },
              notice: (address, written) => {
                if (emailRecovery === 'failing') return Promise.reject(new Error('no mail'));
                notices.push({ address, ...written });
                return Promise.resolve();
              },
            },
          }
        : {}),
    });
  const blobs: MemoryBlobs = new Map();
  const memoryBlobs = createMemoryBlobStore(blobs);
  const history = createHistory({
    store,
    embedder: embedder === null ? undefined : (embedder ?? scriptedEmbedder()),
    now: () => clock.ms,
  });
  // The rooms read and a ghost (#331) name through the identity the listener
  // is given, which for the browser gate is only made once it has a port.
  const people: { identity?: Identity } = {};
  const nameFor = async (viewerId: string, subjectId: string): Promise<string | undefined> => {
    const identity = people.identity;
    if (identity === undefined) return undefined;
    if (!(await identity.moderation.canSee(viewerId, subjectId))) return undefined;
    const profile = await identity.profile(subjectId);
    return profile.ok ? profile.value.displayName : undefined;
  };
  const sync = createSync({
    store: syncStoreSeenBy === undefined ? store : syncStoreSeenBy(store),
    blobs: blobStoreSeenBy === undefined ? memoryBlobs : blobStoreSeenBy(memoryBlobs),
    now: () => clock.ms,
    itemStored: () => {
      history.schedule();
    },
    ghostRider: nameFor,
    // #4318: the configuration's limits, as `instance.ts` hands them.
    ...(config?.riderLimits === undefined ? {} : { limits: config.riderLimits }),
  });
  // #68: over the same store and clock, as `instance.ts` builds it.
  const segments = createSegments({ store, now: () => clock.ms });
  const listenerConfig = { bodyLimitBytes: bodyLimitBytes ?? 16_384, ...config };
  const roomRoutes: MemoryBlobs = new Map();
  const rooms = createRooms({
    store,
    routes:
      roomRoutesSeenBy === undefined
        ? createMemoryBlobStore(roomRoutes)
        : roomRoutesSeenBy(createMemoryBlobStore(roomRoutes)),
    nameFor,
    now: () => clock.ms,
    eventAdmits: (athleteId, eventId) => eventAdmissions.holds(athleteId, eventId),
    ...(roomLimits === undefined ? {} : { limits: roomLimits }),
    ...(roomCode === undefined ? {} : { code: roomCode }),
    // #788: as `instance.ts` wires them — the listener's setting, and the
    // identity's own account read for eligibility.
    // Absent, the product's own reading of an environment that sets nothing.
    publicRooms: (config?.legal ?? NO_LEGAL_SETTINGS).publicRooms,
    eligible: async (caller) => {
      const held = await people.identity?.account(caller);
      return held?.ok === true && held.value.publicRooms.eligible;
    },
    ...(voice === undefined ? {} : { voice }),
    ...(config?.riderLimits?.roomsPerDay === undefined
      ? {}
      : { roomsPerDay: config.riderLimits.roomsPerDay }),
  });
  /** The origin the keys state (#2613): Operate's rotation makes them over the log's transaction with it. */
  const keyOrigin: { value?: string } = {};
  const keysFor = async (origin: string): Promise<InstanceKeys> => {
    keyOrigin.value = origin;
    const keys = createInstanceKeys({
      store,
      secret: keyless === true ? undefined : secretBytes(7),
      origin,
      now: () => Math.floor(clock.ms / 1000),
      // #3913: the test runtime is Node 26, which has MLKEM768-X25519.
      xwing: true,
    });
    if (keyless !== true) await keys.maintain();
    return keys;
  };
  /** Something made only once the listener has a port, forwarded to until then (#777). */
  const forwardingTo = <T extends object>(made: { value?: T }, what: string): T =>
    new Proxy({} as T, {
      get: (_target, key) => {
        const real = made.value;
        if (real === undefined) throw new Error(`the ${what} was used before it was made`);
        const value = Reflect.get(real, key) as unknown;
        return typeof value === 'function'
          ? (value as (...args: unknown[]) => unknown).bind(real)
          : value;
      },
    });
  // The keys state the instance's origin (#1189), so a world whose origin is
  // its listener's makes them once the listener has a port, as it does the identity.
  const madeKeys: { value?: InstanceKeys } = {};
  if (originIsTheListener !== true) madeKeys.value = await keysFor(TEST_ORIGIN);
  const instanceKeys = madeKeys.value ?? forwardingTo(madeKeys, 'instance keys');
  const sealed = createSealed({
    store,
    now: () => clock.ms,
    ...(sealedPrimitives === undefined ? {} : { primitives: sealedPrimitives }),
    ...(refuseClassical === true ? { refuseClassical } : {}),
  });
  // #2709: one model slot, shared by the jobs and the tactics, as `instance.ts` shares it.
  const raceHold = tacticsOptions?.hold ?? createRaceHold({ now: () => clock.ms });
  // The analysis's and the routing's limiters, in one set as `instance.ts` makes them (#4469).
  const riderLimiters = createRateLimiters(() => clock.ms);
  // #5129: over the same store and clock; the switch is the handler's (`served`).
  const events = createEvents({
    store,
    now: () => clock.ms,
    limiters: riderLimiters,
    admissions: eventAdmissions,
    saidAdult: async (caller) => {
      const held = await people.identity?.account(caller);
      return held?.ok === true && held.value.adultConfirmedAt !== null;
    },
    full: () => eventRoomsFull?.() === true,
    ...(eventReads === undefined ? {} : { reads: eventReads }),
    ...(mayTakePart === undefined ? {} : { mayTakePart }),
  });
  const allowance =
    allowanceOptions === undefined
      ? undefined
      : createHostedAllowance({ ...allowanceOptions, store, now: () => clock.ms });
  const analysisJobs =
    analysis === undefined
      ? undefined
      : createAnalysisJobs({
          hold: raceHold,
          ...(allowance === undefined ? {} : { allowance }),
          ...analysis,
          limiters: riderLimiters,
          store,
          now: () => clock.ms,
        });
  const tactics = createTactics({
    local: () => Promise.resolve({ offered: false, model: undefined }),
    resolve: () => Promise.reject(new Error('a test resolved a name')),
    fetch: () => Promise.reject(new Error('a test reached for the network')),
    ...tacticsOptions,
    store,
    origin: TEST_ORIGIN,
    hold: raceHold,
    limiters: riderLimiters,
    now: () => clock.ms,
  });
  // A rider's own hosted key and consent (#1199), under the same secret as the keys.
  const hostedSecret =
    keyless === true ? Promise.resolve(undefined) : importSecretKey(secretBytes(7));
  const ownKey = async (athleteId: string) =>
    ownHostedKeyState(store, await hostedSecret, athleteId);
  const jobKey = async (athleteId: string, jobId?: string) =>
    jobHostedKeyState(
      store,
      await hostedSecret,
      athleteId,
      jobId,
      allowance === undefined || allowanceOptions?.settings === undefined
        ? undefined
        : {
            hasHostedAiReservation: (who, job) => store.hasHostedAiReservation(who, job),
            release: (who, job) => allowance.release(who, job),
          },
      shareModelKey === true,
    );
  const hostedSettings = createHostedSettings({
    store,
    secret: () => hostedSecret,
    ...(shareModelKey === true ? { sharedKey: true } : {}),
    limiters: riderLimiters,
    now: () => clock.ms,
    // As `instance.ts` builds them: the store's consent, key and masking item.
    sources: {
      local: undefined,
      hostedKey: jobKey,
      ...(shareModelKey === true
        ? {
            sharedOperatorKey: async () => (await store.getHostedModelKey())?.athleteId,
          }
        : {}),
      recordedConsent: async (athleteId) => (await store.getHostedConsent(athleteId))?.origin,
      guard: (athleteId) => readMaskingGuard(store, athleteId),
      refusedForNoConsentOrKey: forgetMaskingOnRefusal(store, () => clock.ms),
      behindMasking: (key, guard, record) =>
        hostedBehindMasking(
          key,
          guard,
          hostedFetch ?? (() => Promise.reject(new Error('a test reached for the internet'))),
          record,
        ),
    },
    ...(allowance === undefined ? {} : { allowance }),
  });
  const sidePose = createSidePose({
    local: pictures?.local,
    hostedKey: ownKey,
    hosted: (key) => hostedForPictures(key, pictures?.hostedFetch),
  });
  const madeAdmin: { value?: Admin } = {};
  const adminFor = (identity: Identity): Admin | undefined => {
    if (adminOptions === undefined) return undefined;
    madeAdmin.value = createAdmin({
      store: adminOptions.storeSeenBy === undefined ? store : adminOptions.storeSeenBy(store),
      origin: TEST_ORIGIN,
      ownerKey: rest.moderators?.owner,
      secretKeySet: keyless !== true,
      mainServesAdmin: mainListenerServesAdmin(testConfig(config)),
      roleOf: (athleteId) => identity.moderation.roleOf(athleteId),
      now: () => clock.ms,
      name: config?.name ?? null,
      ...(adminOptions.limits === undefined ? {} : { limits: adminOptions.limits }),
      ...(adminOptions.loopbackPort === undefined
        ? {}
        : { loopbackPort: adminOptions.loopbackPort }),
      ...(adminOptions.addresses === undefined ? {} : { addresses: adminOptions.addresses }),
      ...(adminOptions.kitSecrets === undefined ? {} : { kitSecrets: adminOptions.kitSecrets }),
      // #2650: the world's keys, as `instance.ts` hands them.
      instanceKeys,
    });
    return madeAdmin.value;
  };
  const started = (identity: Identity): Promise<TestInstance> =>
    startTestInstance({
      // #2614: the handler's problem lines, kept as `instance.ts` keeps them.
      problems,
      ...(adminOptions === undefined ? {} : { admin: adminFor(identity) as Admin }),
      sidePose,
      // #2008: the route planner's routing, over the world's clock and the
      // instance's own log, with the engine a test hands (or none: `routing_off`).
      routing: (log) =>
        createRouting({
          engine: routingOptions?.engine,
          log,
          limiters: riderLimiters,
          now: () => clock.ms,
          ...(routingOptions?.routeLimit === undefined
            ? {}
            : { routeLimit: routingOptions.routeLimit }),
        }),
      ...(analysisJobs === undefined ? {} : { analysis: analysisJobs }),
      hostedSettings,
      tactics,
      ...(observe === undefined ? {} : { observe }),
      identity,
      sync,
      segments,
      events,
      ...(withoutOperate === true
        ? {}
        : {
            operate: createOperate({
              store,
              status: {
                now: () => clock.ms,
                startedAt: clock.ms,
                disk: diskSpace(
                  { databasePath: path, blobsPath: directory },
                  { statfs: (at) => statfs(at), device: async (at) => (await stat(at)).dev },
                ),
                tunnel: tunnelReadiness({
                  url: undefined,
                  resolve: () => Promise.reject(new Error('a test resolved a name')),
                  fetch: () => Promise.reject(new Error('a test reached for the network')),
                }),
                keys: keysState(instanceKeys),
                offBoxSeparate: false,
                ...operateStatus,
              },
              // #2609: as `instance.ts` builds them, over the world's store and clock.
              problems,
              analysis: {
                environment: testConfig(listenerConfig),
                resolve: resolve ?? (() => Promise.reject(new Error('a test resolved a name'))),
                now: () => clock.ms,
                hostedKey: ownKey,
                // #2610: as `instance.ts` builds it, through the one module that names the SDK.
                localModel: (settings) =>
                  createLocalModel({
                    settings,
                    resolve: resolve ?? (() => Promise.reject(new Error('a test resolved a name'))),
                  }),
              },
              // #2613: the world's keys, and the same keys over the log's transaction.
              keys: {
                keys: instanceKeys,
                over: (inside) =>
                  createInstanceKeys({
                    store: inside,
                    secret: keyless === true ? undefined : secretBytes(7),
                    origin: keyOrigin.value ?? TEST_ORIGIN,
                    now: () => Math.floor(clock.ms / 1000),
                    xwing: true,
                  }),
              },
              ...(operateRooms === undefined ? {} : { rooms: { ...operateRooms, rooms, nameFor } }),
            }),
          }),
      history,
      rooms,
      instanceKeys,
      sealed,
      config: listenerConfig,
      ...(probes === undefined ? {} : { probes }),
      ...(routes === undefined ? {} : { routes }),
    });
  let identity: Identity;
  let instance: TestInstance;
  if (originIsTheListener === true) {
    // The browser gate's case (#777): a real page signs for the address it
    // really reached, which is known only once the listener has a port. So the
    // handler is given a stand-in that forwards to the identity made then.
    const made: { value?: Identity } = {};
    instance = await started(forwardingTo(made, 'identity'));
    made.value = identityFor(instance.url);
    identity = made.value;
    madeKeys.value = await keysFor(instance.url);
  } else {
    identity = identityFor(TEST_ORIGIN);
    instance = await started(identity);
  }
  people.identity = identity;

  /** Every device the world has seen, by public key, and whose session each token is. */
  const devices = EVERY_DEVICE;
  const holders = new Map<string, TestDevice>();
  /** Which device signed the sealed request a response answers. */
  const signers = new WeakMap<Response, TestDevice>();
  const table = routes ?? ROUTES;
  /** Whether `method path` is a sealed route of this table (#1192). */
  const sealedRoute = (method: string, route: string): boolean => {
    const pathname = route.split('?')[0] ?? route;
    const found = table.find(
      (candidate) =>
        candidate.method === method && matchPath(candidate.path, pathname) !== undefined,
    );
    return found?.sealed === 'only';
  };
  const sessionless = (route: string): boolean =>
    ['/v1/auth/session', '/v1/auth/leave-session', '/v1/auth/link', '/v1/auth/recover'].includes(
      route,
    );

  /** A session token an answer carries is the signer's, or the statement key's device's. */
  const remember = (sent: unknown, answered: unknown, signer: TestDevice | undefined): void => {
    const token = (answered as { sessionToken?: unknown } | null)?.sessionToken;
    if (typeof token !== 'string') return;
    const key = (sent as { publicKey?: unknown } | undefined)?.publicKey;
    const holder = signer ?? (typeof key === 'string' ? devices.get(key) : undefined);
    if (holder !== undefined) holders.set(token, holder);
  };

  const request: IdentityInstance['request'] = async (method, route, callOptions = {}) => {
    const raw =
      callOptions.body === undefined
        ? undefined
        : callOptions.body instanceof Uint8Array
          ? callOptions.body
          : new TextEncoder().encode(JSON.stringify(callOptions.body));
    if (callOptions.plain === true || !instanceKeys.configured || !sealedRoute(method, route)) {
      const headers: Record<string, string> = { ...callOptions.headers };
      if (callOptions.token !== undefined) headers.authorization = `Bearer ${callOptions.token}`;
      if (raw !== undefined) headers['content-type'] = 'application/json';
      return fetch(`${instance.url}${route}`, {
        method,
        headers,
        ...(raw === undefined ? {} : { body: raw }),
      });
    }
    const statementKey = (callOptions.body as { publicKey?: unknown } | undefined)?.publicKey;
    const signer =
      callOptions.signer !== undefined
        ? callOptions.signer
        : callOptions.token !== undefined
          ? holders.get(callOptions.token)
          : sessionless(route) && typeof statementKey === 'string'
            ? devices.get(statementKey)
            : undefined;
    const sealed = await sealFor(world, {
      method,
      path: route,
      ...(raw === undefined ? {} : { body: raw }),
      ...(callOptions.token === undefined ? {} : { token: callOptions.token }),
      signer: signer?.signingKey ?? null,
      // #3913: a world that refuses `v: 1` seals its own calls to the hybrid
      // key — once it holds one; before, it serves `v: 1` (#3935).
      ...(refuseClassical === true && (await world.instanceKeys.holdsHybridKey())
        ? { instanceKey: await currentHybridKey(world) }
        : {}),
    });
    const headers: Record<string, string> = {
      ...callOptions.headers,
      'content-type': 'application/json',
    };
    if (callOptions.token !== undefined) headers.authorization = `Bearer ${callOptions.token}`;
    const response = await fetch(`${instance.url}${SEALED_PATH}`, {
      method: 'POST',
      headers,
      body: JSON.stringify(sealed.envelope),
    });
    const text = await response.text();
    let envelope: unknown;
    try {
      envelope = JSON.parse(text) as unknown;
    } catch {
      envelope = undefined;
    }
    if (
      response.status !== 200 ||
      typeof envelope !== 'object' ||
      envelope === null ||
      !('nonce' in envelope)
    ) {
      // A plaintext refusal before the request opened, exactly as it came.
      return new Response(text === '' ? null : text, {
        status: response.status,
        headers: response.headers,
      });
    }
    const reply = await sealed.openReply(envelope);
    const headers2 = new Headers(response.headers);
    headers2.set('content-type', reply.contentType);
    const bodyless = reply.status === 204 || reply.status === 304;
    const opened = new Response(bodyless ? null : reply.body.slice(), {
      status: reply.status,
      headers: headers2,
    });
    if (signer !== null && signer !== undefined) signers.set(opened, signer);
    return opened;
  };

  const call: IdentityInstance['call'] = async (method, route, callOptions = {}) => {
    const response = await request(method, route, callOptions);
    const text = await response.text();
    const body = text === '' ? null : (JSON.parse(text) as unknown);
    remember(callOptions.body, body, signers.get(response));
    // #3743: every mail is sent after its request is answered. A test reads
    // `mail` straight after `call`, so `call` waits for the queue; a test of
    // the queue itself uses `request`, which does not.
    await identity.mailSettled();
    return { status: response.status, body };
  };

  const nonceFor = async (device: TestDevice): Promise<string> => {
    devices.set(device.publicKey, device);
    const answer = await call('POST', '/v1/auth/challenge', {
      body: { publicKey: device.publicKey },
    });
    const nonce = (answer.body as { nonce?: unknown }).nonce;
    if (typeof nonce !== 'string') throw new Error(`no nonce: ${JSON.stringify(answer)}`);
    return nonce;
  };

  const world: IdentityInstance = {
    instance,
    url: instance.url,
    identity,
    clock,
    eventAdmissions,
    path,
    mail,
    blobs,
    sync,
    segments,
    history,
    rooms,
    roomRoutes,
    instanceKeys,
    sealed,
    analysis: analysisJobs,
    tactics,
    admin: madeAdmin.value,
    confirmations,
    notices,
    call,
    request,
    answeringAs: (path, answer, options) => async (request) => {
      if (new URL(request.url).pathname !== SEALED_PATH) return instance.handler(request);
      let parsed: unknown;
      try {
        parsed = JSON.parse(await request.clone().text());
      } catch {
        return instance.handler(request);
      }
      const envelope =
        typeof parsed === 'object' && parsed !== null
          ? parseSealedEnvelope(parsed as Record<string, unknown>)
          : undefined;
      const recipient =
        envelope === undefined ? undefined : await instanceKeys.encryptionKey(envelope.keyId);
      if (envelope === undefined || recipient === undefined) return instance.handler(request);
      const token = /^Bearer (.+)$/.exec(request.headers.get('authorization') ?? '')?.[1];
      const binding = {
        instanceOrigin: identity.origin,
        keyId: envelope.keyId,
        tokenSha256: token === undefined ? null : toHex(await sha256(utf8Encode(token))),
      };
      let opened;
      try {
        opened = await openSealedRequest(instanceHpkePrimitives, recipient, envelope, binding);
      } catch {
        return instance.handler(request);
      }
      const named = decodeFrame(unpad(opened.padded)).header.path;
      const inner = (typeof named === 'string' ? named : '').split('?')[0];
      if (inner !== path) return instance.handler(request);
      const replaced = answer();
      if (replaced.status !== 200 && options?.sealed !== true) return replaced;
      const writer = await sealedReplyWriter(instanceHpkePrimitives, opened.context, binding);
      const body = new Uint8Array(await replaced.arrayBuffer());
      return Response.json(
        await writer.reply(
          replaced.status,
          replaced.headers.get('content-type') ?? 'application/json',
          body,
        ),
      );
    },
    holds: (device, token) => {
      devices.set(device.publicKey, device);
      holders.set(token, device);
    },
    nonceFor,
    signIn: async (device, extra = {}) => {
      const nonce = await nonceFor(device);
      const answer = await call('POST', '/v1/auth/session', {
        body: { ...(await device.statement(nonce)), ...extra },
      });
      return { status: answer.status, body: answer.body as Record<string, unknown> };
    },
    databaseBytes: async () => {
      const parts: string[] = [];
      for (const file of [path, `${path}-wal`, `${path}-shm`]) {
        if (existsSync(file)) parts.push((await readFile(file)).toString('latin1'));
      }
      return parts.join('');
    },
    freshRead: async (read) => {
      const fresh = await openStore(path);
      try {
        return await read(fresh);
      } finally {
        await fresh.close();
      }
    },
    close: async () => {
      tactics.stop();
      await tactics.idle();
      await analysisJobs?.stop();
      await instance.listening.close();
      await history.idle();
      await store.close();
      await rm(directory, { recursive: true, force: true });
    },
  };
  return world;
}
