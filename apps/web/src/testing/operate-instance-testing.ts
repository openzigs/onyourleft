// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The REAL instance for the Operate area's tests (#2603): `apps/instance`'s
 * own handler, identity, Operate route (#2602) and a real SQLite file, reached
 * through each device's `send` with no network, as `moderation-port.test.ts`
 * reaches it. Test support, never shipped.
 *
 * The instance is started naming one device as `OYL_INSTANCE_OWNER_KEY` and
 * another as `OYL_INSTANCE_DEPUTY_KEY`, with approval required, so a third
 * device's account is a rider whose `moderatorRole` is `null`. Its operator
 * log is written the way a real writer writes it — through
 * `SqlStore.recordOperatorAction` on a second connection, closed before the
 * app reads.
 *
 * `apps/instance` is imported by a computed path, for `instance-port.test.ts`'s
 * reason; the shape it is used through is written down here.
 */

import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { toHex, unixSeconds } from '@onyourleft/domain';
import { ensureDeviceSigningKey } from '@onyourleft/store';
import { createStoreHarness, type StoreHarness } from '@onyourleft/store/testing';

import { createInstancePort, type InstanceStorage } from '../instance/instance-port';
import type { InstanceSend } from '../instance/instance-transport';
import { createModerationPort } from '../instance/moderation-port';
import type { OperatePortDependencies } from '../instance/operate-port';
import { readInstanceAccount } from '../instance/sign-in';
import { LOADED_LOCALLY } from '../instance/testing';
import { ensureLocalAthlete, LOCAL_ATHLETE } from '../local-athlete';

/** What a test writes to the operator log with, through the instance's own store. */
interface OperatorLogWriter {
  recordOperatorAction(
    entry: {
      actor:
        | { source: 'app'; athleteId: string }
        | { source: 'cli' }
        // #2641: the instance's own admin pages, by listener.
        | { source: 'admin_tunnel' | 'admin_loopback'; athleteId: string | null }
        // #2784: the setup wizard, and the instance's own start, naming nobody.
        | { source: 'setup' | 'start' };
      action: string;
      at: number;
    },
    change: () => { outcome: 'done' | 'refused'; detail?: string | null; value: undefined },
  ): Promise<{ logId: number }>;
}

/** One backup run as the `backup` command records it (`apps/instance` §`BackupRun`). */
export type BackupRunWritten =
  | {
      readonly outcome: 'done';
      readonly at: number;
      readonly snapshot: string;
      readonly rows: number;
      readonly blobs: number;
      readonly databaseSha256: string;
      readonly sizeBytes: number;
      readonly offBox: 'copied' | 'failed' | 'not-configured';
      readonly removed: number;
      readonly backupsFreeBytes: number | null;
      readonly offBoxFreeBytes: number | null;
      readonly intervalSeconds: number | null;
    }
  | {
      readonly outcome: 'failed';
      readonly at: number;
      readonly error: string;
      readonly intervalSeconds: number | null;
    };

/** What a test writes backups and reads requests with, through the instance's own store (#2606). */
interface BackupWriter {
  recordBackup(
    run: BackupRunWritten,
    requestId?: number,
  ): Promise<{ readonly id: number; readonly served: boolean }>;
  pendingBackupRequest(): Promise<
    { readonly id: number; readonly requestedAt: number } | undefined
  >;
}

/** A room a room worker holds (`apps/instance` §`LiveRoom`, #2612). */
export interface LiveRoomHeld {
  readonly roomId: string;
  readonly phase: 'lobby' | 'countdown' | 'running' | 'finished' | 'closed';
  readonly athleteIds: readonly string[];
}

/** What the instance's Rooms reads from its room workers and ends through (#2612). */
interface RoomRouterStandIn {
  live(): Promise<readonly LiveRoomHeld[]>;
  end(roomId: string, commit: () => Promise<boolean>): Promise<boolean>;
}

export interface OperateInstance {
  readonly instance: {
    handler(request: Request): Promise<Response>;
    /** The handler's own log sink (#2614). */
    readonly log: (line: string) => void;
    /** Every line the handler's sink got. */
    readonly lines: readonly string[];
  };
  /** The instance's riders' rooms, made here as `POST /v1/rooms` makes them (#2612). */
  readonly rooms: {
    create(
      caller: { readonly athleteId: string },
      body: Readonly<Record<string, unknown>>,
    ): Promise<{ readonly ok: boolean; readonly value?: { readonly roomId: string } }>;
  };
  readonly clock: { ms: number };
  readonly instanceKeys: {
    show(): Promise<{ readonly card: string; readonly fingerprint: string }>;
  };
  /** A handler answering, as this instance, one sealed inner route. */
  answeringAs(path: string, answer: () => Response): (request: Request) => Promise<Response>;
  freshRead<T>(read: (store: OperatorLogWriter & BackupWriter) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

interface IdentityTesting {
  readonly TEST_ORIGIN: string;
  startIdentityInstance(options: {
    registration: 'approval' | 'open';
    moderators: { owner: string; deputy?: string };
    keyless?: boolean;
    withoutOperate?: boolean;
    operateRooms?: RoomRouterStandIn;
  }): Promise<OperateInstance>;
}

/** The instance's log module (#2614), by a computed path for the same reason. */
const INSTANCE_LOG = join(dirname(fileURLToPath(import.meta.url)), '../../../instance/src/log.ts');

/**
 * Write a line through the instance's own sink as the instance writes one
 * (`logEvent`, so through its one redaction) — #2614's problem lines.
 */
export async function writeInstanceLine(
  world: OperateInstance,
  event: string,
  detail: Record<string, unknown>,
): Promise<void> {
  const log = (await import(/* @vite-ignore */ INSTANCE_LOG)) as {
    logEvent(sink: (line: string) => void, event: string, detail: Record<string, unknown>): void;
  };
  log.logEvent(world.instance.log, event, detail);
}

/** A path, not a URL: under jsdom a URL resolved here is `http:`, which the loader refuses. */
const INSTANCE_TESTING = join(
  dirname(fileURLToPath(import.meta.url)),
  '../../../instance/src/auth/identity-testing.ts',
);
const NOW = unixSeconds(1_790_000_000);

let loaded: IdentityTesting | undefined;
const worlds: OperateInstance[] = [];
const harnesses: StoreHarness[] = [];
/**
 * Device stores a closed world gave back, each still holding its local athlete
 * and signing key (#3943). A world is a fresh instance with fresh devices'
 * sessions, and no case here depends on a key no other world has used, so a
 * later world's device takes one of these rather than opening a new store and
 * making a new key: every world opened three, and that was a third of a
 * case's time. Within one world every device's store is still its own.
 */
const spareHarnesses: StoreHarness[] = [];

async function identityTesting(): Promise<IdentityTesting> {
  loaded ??= (await import(/* @vite-ignore */ INSTANCE_TESTING)) as IdentityTesting;
  return loaded;
}

/**
 * Close every instance this module opened, and take back every device store
 * for a later world's devices (#3943): each test file's `afterEach`.
 */
export async function closeOperateWorlds(): Promise<void> {
  for (const world of worlds.splice(0)) await world.close();
  spareHarnesses.push(...harnesses.splice(0));
}

/** A device's `localStorage`, in memory. */
export function deviceStorage(): InstanceStorage {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => void map.set(key, value),
    removeItem: (key) => void map.delete(key),
    get length() {
      return map.size;
    },
    key: (index) => [...map.keys()][index] ?? null,
  };
}

export interface OperateDevice {
  /** What this device's operate port is built over: it seals, so it signs. */
  readonly dependencies: OperatePortDependencies;
  readonly publicKey: string;
  connect(): Promise<void>;
  /** This device's own id on the instance, once connected. */
  athleteId(): string;
  /** The fingerprint this device pinned the instance's identity key at (#2613), once connected. */
  pin(): string | undefined;
}

/** A device with its own store and key, not yet connected. */
export async function anOperateDevice(
  send: InstanceSend,
  name: string,
  card: () => Promise<string | undefined>,
): Promise<OperateDevice> {
  const testing = await identityTesting();
  const store = spareHarnesses.pop() ?? createStoreHarness();
  harnesses.push(store);
  const storage = deviceStorage();
  const signingKey = () =>
    store.write(async (open) => {
      await ensureLocalAthlete(open, NOW);
      return ensureDeviceSigningKey(open, LOCAL_ATHLETE);
    });
  const dependencies: OperatePortDependencies = {
    storage,
    loadedFrom: LOADED_LOCALLY,
    signingKey,
    send,
    now: () => NOW * 1000,
  };
  const port = createInstancePort({
    ...dependencies,
    ensureLocalAthlete: () => store.write(async (open) => ensureLocalAthlete(open, NOW)),
  });
  return {
    dependencies,
    publicKey: toHex((await signingKey()).publicKey),
    connect: async () => {
      const outcome = await port.connect(testing.TEST_ORIGIN, name, await card());
      if (outcome.kind !== 'connected') throw new Error(`connect: ${JSON.stringify(outcome)}`);
    },
    athleteId: () => readInstanceAccount(storage)?.instanceAthleteId ?? '',
    pin: () => readInstanceAccount(storage)?.pin,
  };
}

export interface OperateWorld {
  readonly world: OperateInstance;
  /** Every request a device sent, by URL: the outer path only, since a sealed one is `/v1/sealed`. */
  readonly sent: string[];
  readonly owner: OperateDevice;
  readonly deputy: OperateDevice;
  /** An account waiting for approval: a rider whose `moderatorRole` is `null`. */
  readonly rider: OperateDevice;
  /** Approve {@link rider}, as the owner does from the Moderation screen. */
  readonly approveRider: () => Promise<void>;
  /** One more device connected as a new rider, whose account waits for approval (#2605). */
  readonly anotherRider: (name: string) => Promise<OperateDevice>;
  /** What the room workers hold (#2612): a test adds rooms here; an end takes one out. */
  readonly liveRooms: LiveRoomHeld[];
}

/** An approval-required instance whose owner, deputy and one rider are each a device here. */
export async function operatedWorld(
  options: {
    readonly withoutOperate?: boolean;
    /** The deployment makes the off-box copy outside the instance (#5117). */
    readonly offBoxSeparate?: boolean;
  } = {},
): Promise<OperateWorld> {
  const testing = await identityTesting();
  const started: { world?: OperateInstance } = {};
  const sent: string[] = [];
  const send: InstanceSend = (url, init) => {
    if (started.world === undefined) throw new Error('no instance yet');
    sent.push(url);
    return started.world.instance.handler(new Request(url, init));
  };
  const card = async (): Promise<string> => {
    if (started.world === undefined) throw new Error('no instance yet');
    return (await started.world.instanceKeys.show()).card;
  };
  const owner = await anOperateDevice(send, 'Owner', card);
  const deputy = await anOperateDevice(send, 'Deputy', card);
  const rider = await anOperateDevice(send, 'Rider', card);
  // #2612: the room workers, as a list; an end runs its commit as the router does.
  const liveRooms: LiveRoomHeld[] = [];
  const operateRooms: RoomRouterStandIn = {
    live: () => Promise.resolve([...liveRooms]),
    end: async (roomId, commit) => {
      if (!(await commit())) return false;
      const at = liveRooms.findIndex((room) => room.roomId === roomId);
      if (at !== -1) liveRooms.splice(at, 1);
      return true;
    },
  };
  const world = await testing.startIdentityInstance({
    registration: 'approval',
    moderators: { owner: owner.publicKey, deputy: deputy.publicKey },
    ...(options.withoutOperate === true ? { withoutOperate: true } : {}),
    ...(options.offBoxSeparate === true ? { operateStatus: { offBoxSeparate: true } } : {}),
    operateRooms,
  });
  started.world = world;
  worlds.push(world);
  await owner.connect();
  world.clock.ms += 60_000;
  await deputy.connect();
  world.clock.ms += 60_000;
  await rider.connect();
  return {
    world,
    sent,
    owner,
    deputy,
    rider,
    liveRooms,
    approveRider: async () => {
      const decided = await createModerationPort(owner.dependencies).decideRegistration(
        rider.athleteId(),
        'approve',
        'ok',
      );
      if (decided.kind !== 'done') throw new Error(`approve: ${JSON.stringify(decided)}`);
    },
    anotherRider: async (name) => {
      const device = await anOperateDevice(send, name, card);
      // An hour on: new accounts are limited per client address, and every
      // device here is the same address.
      world.clock.ms += 3_600_000;
      await device.connect();
      return device;
    },
  };
}

/** An instance with no `OYL_INSTANCE_SECRET_KEY`, which seals nothing, and its owner connected. */
export async function keylessOwner(): Promise<OperateDevice> {
  const testing = await identityTesting();
  const started: { world?: OperateInstance } = {};
  const send: InstanceSend = (url, init) => {
    if (started.world === undefined) throw new Error('no instance yet');
    return started.world.instance.handler(new Request(url, init));
  };
  const device = await anOperateDevice(send, 'Owner', () => Promise.resolve(undefined));
  const world = await testing.startIdentityInstance({
    registration: 'open',
    moderators: { owner: device.publicKey },
    keyless: true,
  });
  started.world = world;
  worlds.push(world);
  await device.connect();
  return device;
}

/** Write `count` operator log entries from the CLI, one a minute, as the operator's commands do. */
export async function writeOperatorEntries(world: OperateInstance, count: number): Promise<void> {
  await world.freshRead(async (store) => {
    for (let index = 0; index < count; index += 1) {
      await store.recordOperatorAction(
        { actor: { source: 'cli' }, action: 'backup', at: 1_790_001_000 + index * 60 },
        () => ({ outcome: 'done', detail: `blobs=${String(index)}`, value: undefined }),
      );
    }
  });
}

/** The instance's clock, in Unix seconds. */
export function instanceSeconds(world: OperateInstance): number {
  return Math.floor(world.clock.ms / 1000);
}

/**
 * A scheduled snapshot `ageSeconds` old by the instance's clock, as
 * `backup-loop` records one: six-hourly, its name made from its time.
 */
export function aSnapshot(
  world: OperateInstance,
  ageSeconds: number,
  extra: Partial<Extract<BackupRunWritten, { outcome: 'done' }>> = {},
): Extract<BackupRunWritten, { outcome: 'done' }> {
  const at = instanceSeconds(world) - ageSeconds;
  return {
    outcome: 'done',
    at,
    snapshot: `snapshot-${new Date(at * 1000).toISOString().replace(/[:.]/g, '-')}`,
    rows: 100 + ageSeconds,
    blobs: 7,
    databaseSha256: 'a'.repeat(64),
    sizeBytes: 2_000_000,
    offBox: 'copied',
    removed: 0,
    backupsFreeBytes: 9_000_000_000,
    offBoxFreeBytes: 9_000_000_000,
    intervalSeconds: 21_600,
    ...extra,
  };
}

/** Record each run, oldest first, as the `backup` service writes them. */
export async function writeBackups(
  world: OperateInstance,
  runs: readonly BackupRunWritten[],
): Promise<void> {
  await world.freshRead(async (store) => {
    for (const run of runs) await store.recordBackup(run);
  });
}

/**
 * Serve the waiting "back up now" as `backup-loop` does: the run's record and
 * the request marked served in one transaction. Throws when none waits.
 */
export async function serveBackupRequest(
  world: OperateInstance,
  run: BackupRunWritten,
): Promise<void> {
  await world.freshRead(async (store) => {
    const request = await store.pendingBackupRequest();
    if (request === undefined) throw new Error('no backup request is waiting');
    const { served } = await store.recordBackup(run, request.id);
    if (!served) throw new Error('the request was not served');
  });
}

/**
 * A `send` over `world` that counts every SEALED request whose inner path is
 * `path` — opened by the instance itself, since nobody between can read one —
 * and answers it as a route that does not exist.
 */
export function countingSealed(
  world: OperateInstance,
  path: string,
): { readonly send: InstanceSend; count(): number } {
  let count = 0;
  const counting = world.answeringAs(path, () => {
    count += 1;
    return Response.json({ error: { code: 'not_found' } }, { status: 404 });
  });
  return { send: (url, init) => counting(new Request(url, init)), count: () => count };
}

/**
 * A rider's room made on `world` as `POST /v1/rooms` makes one (#2612), by the
 * athlete `athleteId`, a second after the last on the world's clock so the
 * list's newest-first order is the order they were made in. Its id.
 */
export async function roomMadeBy(
  world: OperateInstance,
  athleteId: string,
  kind: 'group' | 'race',
): Promise<string> {
  world.clock.ms += 1000;
  const made = await world.rooms.create(
    { athleteId },
    {
      kind,
      ridingPosition: 'hoods',
      loop: false,
      lengthMetres: 1000,
      grades: [[0, 1]],
      // A route the instance takes: a line with a length and a height on it.
      gpx:
        `<gpx version="1.1"><!-- ${kind} ${String(world.clock.ms)} --><trk><trkseg>` +
        '<trkpt lat="0" lon="0"><ele>1</ele></trkpt><trkpt lat="0" lon="0.009"/>' +
        '</trkseg></trk></gpx>',
    },
  );
  if (!made.ok || made.value === undefined) throw new Error('no room made');
  return made.value.roomId;
}
