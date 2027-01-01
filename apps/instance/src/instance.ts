// SPDX-License-Identifier: AGPL-3.0-or-later

import { lookup } from 'node:dns/promises';
import { mkdir, stat, statfs } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import { createAdmin, isAdminPath, standaloneAnswer, type Admin } from './admin/admin.ts';
import { NOTHING_HERE } from './admin/pages.ts';
import {
  createPhoneAlerts,
  PHONE_ALERT_PERIOD_MS,
  PhoneAlertCounters,
  type PhoneAlerts,
} from './alerts/phone-alerts.ts';
import { pushToNtfy, readPhoneTopic, type SendPush } from './alerts/phone-push.ts';
import { createIdentity, type Identity } from './auth/identity.ts';
import { createRateLimiters, sweepPeriodMs, type RateLimiters } from './auth/rate-limit.ts';
import { ROOM_SESSIONS_PERIOD_MS } from './auth/room-sessions.ts';
import { createDiskBlobStore } from './blob/disk-blob-store.ts';
import { identitySettings, type Config } from './config.ts';
import { createHandler, mainListenerServesAdmin, type Handler } from './handler.ts';
import {
  HOSTED_KEY_NO_SECRET,
  HOSTED_KEY_UNREADABLE,
  hostedKeyState,
  importSecretKey,
  ownHostedKeyState,
  pictureHostedKeyState,
  jobHostedKeyState,
  jobKeyHolder,
  hostedOriginOf,
  sameHostedOrigin,
  type HostedKeyState,
  type SecretKey,
} from './analysis/hosted-key.ts';
import { createHostedSettings, type HostedSettings } from './analysis/hosted-settings.ts';
import { createHostedAllowance, type HostedAllowance } from './analysis/allowance.ts';
import { createSharedCredit, type SharedCredit } from './analysis/shared-credit.ts';
import { agentEngine, replanEngine } from './analysis/engine.ts';
import { modelForSource, type SourceOptions, type SourcesForJob } from './analysis/source.ts';
import { effectiveAnalysisSettings, type EffectiveAnalysisSettings } from './analysis/settings.ts';
import { hostedBehindMasking, readMaskingGuard } from './analysis/hosted.ts';
import { sentRecorder } from './analysis/sent-log.ts';
import { forgetMaskingOnRefusal } from './analysis/masking-item.ts';
import {
  createTactics,
  tacticsLocalOf,
  type Tactics,
  type TacticsHosted,
  type TacticsLocal,
} from './analysis/tactics.ts';
import { createRaceHold } from './analysis/tactics-hold.ts';
import {
  ANALYSIS_SWEEP_PERIOD_MS,
  createAnalysisJobs,
  type AnalysisJobs,
} from './analysis/jobs.ts';
import { createLocalModel, createLocalPictureModel } from './analysis/model.ts';
import {
  createInstanceKeys,
  hybridStartRefusal,
  InstanceKeysUnavailable,
  NO_HYBRID_ALGORITHM_SENTENCE,
  type InstanceKeys,
} from './keys/instance-keys.ts';
import type { ModelConnection } from './analysis/model-turn.ts';
import { hostedForPictures, SIDE_POSE_PICTURE_QUESTION } from './camera/hosted-pictures.ts';
import { createSidePose } from './camera/side-pose.ts';
import { createRouting, type InstanceRouting } from './routing/routing.ts';
import { createValhalla } from './routing/valhalla.ts';
import type { Resolver } from './history/address.ts';
import { createOllamaEmbedder } from './history/embedder.ts';
import { createHistory, RETRY_PERIOD_MS, type History } from './history/history.ts';
import { createRecentProblems, keepProblems, logEvent, logUnhandled, type LogSink } from './log.ts';
import { securityTxtExpired } from './security-txt.ts';
import type { SecretFromFile } from './setup/secrets.ts';
import { asksForAPage } from './site/welcome.ts';
import { createExampleAddressSetup, createSetup, type Setup } from './setup/setup.ts';
import {
  EXAMPLE_ADDRESS_LOG_EVENT,
  localTimeText,
  mintSetupCode,
  SETUP_CODE_FILE,
  SETUP_LOG_EVENT,
  setupAddress,
} from './setup/setup-code.ts';
import { isSetupPath } from './setup/setup-routes.ts';
import { HttpCounters, renderMetrics } from './metrics.ts';
import { createSmtpMailer, MailCounters } from './mail/smtp-mailer.ts';
import { errorResponse } from './errors.ts';
import { listen, sweepOnBoundaries, type Listening, type SweepTimers } from './node-listener.ts';
import { assessReadiness, type MigrationState } from './readiness.ts';
import type { InstanceProbes, SidePose } from './route-kit.ts';
import { planFor } from './room/room-plan.ts';
import { DEFAULT_ROOM_CAPACITY } from './room/core/settings.ts';
import { RoomRouter, type ReservedEvent, type RoomLookup } from './room/node/router.ts';
import { createRooms, ROOM_SWEEP_PERIOD_MS, type Rooms } from './rooms/rooms.ts';
import { NOTICE_RETENTION_SWEEP_PERIOD_MS } from './moderation/notice-retention.ts';
import { xwingAvailable } from './auth/crypto.ts';
import { createSealed } from './sealed/sealed.ts';
import { SealedVersionCounts } from './sealed/version-counts.ts';
import { isTemplateOrigin, type ServerConfig } from './server-config.ts';
import {
  holdsHybridKeyAt,
  MIGRATE_COMMAND,
  migrationState,
  openServingStore,
} from './store/serving.ts';
import type { SqlStore } from './store/sql-store.ts';
import {
  createOperate,
  type OperateAnalysisSources,
  type OperateRoomSources,
} from './operate/operate.ts';
import { statusSources, tunnelReadiness, type DiskProbe } from './operate/status.ts';
import { createEventAdmissions } from './events/admissions.ts';
import { createEvents, type Events } from './events/events.ts';
import { KEPT_BACK_SECONDS, WAITS_FOR_ROOM_SECONDS } from './events/reserve.ts';
import { createSegments, type Segments } from './segments/segments.ts';
import { createSync, type Sync } from './sync/sync.ts';
import { createDiscordClient } from './voice/discord.ts';
import { createRoomVoice, type RoomVoice } from './voice/room-voice.ts';
import { createVoiceModeration, type VoiceModeration } from './voice/voice-moderation.ts';

/** How often the instance sends the notices of recovery it owes (#3743): every hour. */
const OWED_NOTICE_PERIOD_MS = 60 * 60_000;
/**
 * How long a stop waits for the mail queue (#3781): a mail in hand usually
 * goes in a second or two, and Docker's own default grace is 10 s, which the
 * rooms and the store need some of. A mail still waiting after it is lost
 * with the process, as it would have been before the queue.
 */
export const MAIL_DRAIN_MS = 3_000;

/**
 * The running instance, put together (#780, #791): the store opened (never
 * migrated here), the accounts on it, the room router and its workers, the
 * HTTP handler, and the one Node listener that serves both — requests to the
 * handler and room sockets to the router.
 *
 * ## Start-up, and a box coming back from a reboot
 *
 * | The database is… | The instance… |
 * |---|---|
 * | at the head this build expects | opens it and is ready as soon as every room worker is |
 * | being migrated (`migrate` is running) | listens, answers `/health`, and is NOT ready — `/ready` is 503 and every room socket and identity route is refused — until the migration has finished, then opens it |
 * | behind, and nothing is migrating | **refuses to start**, naming the command ({@link InstanceRefusal}) |
 * | ahead (a newer build migrated it) | refuses to start: this build does not know the newer tables |
 *
 * ## Shutdown
 *
 * {@link StartedInstance.stop}: no new socket, every room socket closed
 * `1001 server-stopping`, every result a room worker handed over written, and
 * then the listener and the store closed. `serve.ts` calls it on SIGTERM,
 * which is what Docker sends.
 */

/**
 * Every address a name resolves to, as the operating system's resolver gives
 * them — what the history index's embedding address is checked against on
 * every connection (ADR 0040 D-6).
 */
export const systemResolver: Resolver = async (hostname) =>
  (await lookup(hostname, { all: true, verbatim: true })).map((entry) => entry.address);

/**
 * The longest the instance waits between two passes over its keys (#1189):
 * an hour, so a key the operator rotated from the command line, or a clock
 * that moved, is picked up within it. The rule decides what a pass does; this
 * only bounds how stale its schedule can get.
 */
const KEYS_RETRY_SECONDS = 3600;

/**
 * How soon a key pass tries again when an operator's `instance-key` command
 * holds the key lease (#1203): long enough for the command to finish, which
 * takes milliseconds.
 */
const KEYS_BUSY_RETRY_MS = 5_000;

/**
 * The longest a room socket's lookup waits for the room's voice link (#875):
 * two seconds. ⚠️ The author's number. Making a channel and its invite is two
 * requests to Discord; a socket whose wait runs out is welcomed with no link,
 * and the channel goes on being made, so the next socket's welcome has it.
 */
export const VOICE_INVITE_WAIT_MS = 2_000;

/**
 * How often the instance looks for a cancelled event with its room still open
 * (#5130). *The author's choice*: a cancelled ride stops within a quarter of a
 * minute, for one indexed read of the few rooms that are open.
 */
export const EVENT_CHECK_PERIOD_MS = 15_000;

/** Node's own disk calls, for the owner's Status (#2604): `operate/status.ts` loads no builtin. */
export const NODE_DISK_PROBE: DiskProbe = {
  statfs: (path) => statfs(path),
  device: async (path) => (await stat(path)).dev,
};

/** The instance will not start, and says why — with the command that fixes it. */
export class InstanceRefusal extends Error {
  override readonly name = 'InstanceRefusal';
}

/** Why an instance with `required` usernames and no mailer does not start (#3918). */
export const USERNAMES_REQUIRED_WITHOUT_MAIL =
  'OYL_INSTANCE_USERNAMES=required asks every new rider for an email address, and no mail is set up, so every sign-up would be refused: set the OYL_INSTANCE_SMTP_* settings (docs/self-hosting/vps.md, section 5.5), or set OYL_INSTANCE_USERNAMES to on or off.';

export interface InstanceOptions {
  readonly config: Config;
  readonly server: ServerConfig;
  readonly version: string;
  readonly notices: string;
  readonly log: LogSink;
  /** Unix milliseconds. */
  readonly now?: () => number;
  /** How often a waiting instance looks at the migration again. */
  readonly migrationPollMs?: number;
  /** How soon a key pass tries again while the key lease is held elsewhere (#1203): 5 s unless a test says otherwise. */
  readonly keysBusyRetryMs?: number;
  /** How the embedding model's name is resolved: {@link systemResolver} unless a test says otherwise. */
  readonly resolve?: Resolver;
  /** The timers the rate-limit sweep runs on (#892) — Node's own unless a test's. */
  readonly sweepTimers?: SweepTimers;
  /**
   * The countdown a room gets when its own course names none — a race a rider
   * made over HTTP (`rooms.ts` stores `null` for one). Unset, the room core's
   * `DEFAULT_COUNTDOWN_MS` (10 s), which is what a running instance always
   * uses: `serve.ts` never sets this. A test sets it so a race made over HTTP
   * does not wait out ten real seconds before its first tick (#1076); every
   * other part of the countdown — the message, its riders, the start — is the
   * same code at either length.
   */
  readonly defaultCountdownMs?: number;
  /** How often a cancelled event's room is looked for (#5130): {@link EVENT_CHECK_PERIOD_MS} unless a test's. */
  readonly eventCheckPeriodMs?: number;
  /** How often a room connection's session is asked after: {@link ROOM_SESSIONS_PERIOD_MS} unless a test's. */
  readonly roomSessionsPeriodMs?: number;
  /** How long a stop waits for the mail queue (#3781): {@link MAIL_DRAIN_MS} unless a test's. */
  readonly mailDrainMs?: number;
  /** A new room's id: `rooms.ts`'s, from the CSPRNG, unless a test's (#2702). */
  readonly roomId?: () => string;
  /** The `fetch` the hosted model is reached through: the platform's unless a test's. */
  readonly hostedFetch?: typeof globalThis.fetch;
  /** The `fetch` Discord is reached through, for voice (#874): the platform's unless a test's. */
  readonly discordFetch?: typeof globalThis.fetch;
  /** How long a room socket waits for its voice link (#875): {@link VOICE_INVITE_WAIT_MS} unless a test's. */
  readonly voiceInviteWaitMs?: number;
  /**
   * The secrets `setup/secrets.ts` read from their files in the secrets folder
   * (#2781, ADR 0080 D-4): what the loopback Keys page's emergency kit holds.
   * None when every secret came from the environment.
   */
  readonly kitSecrets?: readonly SecretFromFile[];
  /**
   * Where the setup's AI step looks for Ollama (#2792): `analysis/ollama-setup.ts`
   * §`OLLAMA_ADDRESSES` unless a test's, which must never reach a real one.
   */
  readonly ollamaAddresses?: readonly string[];
  /**
   * `OYL_INSTANCE_SECRETS_DIR` (#2784, ADR 0080 D-2): where the setup code's
   * file is written at every start while the first-run setup is open, and
   * removed from once the code is used or the setup is done. And where the
   * topic the owner's phone alerts are pushed to is read from (#5124).
   */
  readonly secretsDirectory?: string;
  /** How an alert is pushed to the owner's phone (#5124): `pushToNtfy`, unless a test's. */
  readonly sendPush?: SendPush;
  /** How long a stop waits for the last of them: `PHONE_ALERT_DRAIN_MS` unless a test's. */
  readonly phoneAlertDrainMs?: number;
}

export interface StartedInstance {
  readonly url: string;
  readonly listening: Listening;
  /** The admin pages' loopback listener (#2643), when `OYL_INSTANCE_ADMIN_LOOPBACK_PORT` is set. */
  readonly adminLoopback: Listening | undefined;
  readonly router: RoomRouter;
  /** Resolves once the store is open and rooms may be admitted. */
  readonly opened: Promise<void>;
  /**
   * How many rate-limit keys — internet addresses among them — the accounts,
   * the rooms, the analysis and the routing hold now (#892, #4469).
   */
  heldRateLimitKeys(): number;
  /**
   * The analysis model (#1096), once the store is open and when one is
   * configured at a local address; `undefined` otherwise. The job engine
   * (#1095) runs the agent (#1098) over it.
   */
  analysisModel(): ModelConnection | undefined;
  /**
   * The analysis jobs (#1095), once the store is open on an instance with
   * accounts; `undefined` otherwise.
   */
  analysisJobs(): AnalysisJobs | undefined;
  /** Resolves once the jobs a stopped instance left unended have been failed `interrupted`. */
  readonly jobsRecovered: Promise<void>;
  /**
   * A rider's own hosted key and consent (#1199), and the test question
   * (#1251) — built over the SAME sources the job engine is handed, which is
   * what `instance.test.ts` reads this for. `undefined` until the store is
   * open on an instance with accounts.
   */
  hostedSettings(): HostedSettings | undefined;
  /**
   * The side camera's look (#1106), as the route is handed it: what
   * `instance.test.ts` reads to show a picture never reaches the shared key
   * (#3512), nor the project's key on a metered instance (#3513). `undefined`
   * until the store is open on an instance with accounts.
   */
  sidePose(): SidePose | undefined;
  /**
   * The AI pacer's and AI bots' calls (#2709, #2712), as the routes are handed
   * them: what `instance.test.ts` reads to show a call on the project's key is
   * admitted, keyed, sourced and masked as a write-up is (#4004). `undefined`
   * until the store is open on an instance with accounts.
   */
  tactics(): Tactics | undefined;
  /**
   * The hosted model key (#1097), opened with `OYL_INSTANCE_SECRET_KEY` if it
   * can be — what `analysis/source.ts` §`modelForSource` is handed by the
   * job engine (#1095). `none` until the store is open.
   */
  hostedModelKey(): Promise<HostedKeyState>;
  /** Resolves once the hosted key's state has been logged at opening. */
  readonly hostedKeyReported: Promise<void>;
  /**
   * The instance's own keys (#1189), once the store is open; `undefined`
   * before. What `/v1/sealed` (#1191) unwraps with.
   */
  instanceKeys(): InstanceKeys | undefined;
  /** Resolves once the first pass over the instance's keys has run and been logged. */
  readonly keysMaintained: Promise<void>;
  /**
   * The rooms' Discord voice (#874), once the store is open on an instance with
   * accounts and a bot configured; `undefined` otherwise.
   */
  voice(): RoomVoice | undefined;
  /** Resolves once voice has asked Discord about its server and the first voice sweep has run. */
  readonly voiceReady: Promise<void>;
  stop(): Promise<void>;
}

function refusalFor(state: MigrationState, databasePath: string): string | undefined {
  if (state === 'behind') {
    return `The database at ${databasePath} is not migrated to this build. Run \`${MIGRATE_COMMAND}\` first (the deploy's migrate step), then start the instance.`;
  }
  if (state === 'ahead') {
    return `The database at ${databasePath} was migrated by a newer build than this one. Run the newer build, or restore a backup taken before it (docs/operating-an-instance.md).`;
  }
  return undefined;
}

/**
 * The `analysis-model` log line's fields (#1096, #2609): the state, the code it
 * is off for, and where it is set. Never the model's name or address.
 */
function analysisModelLine(settings: EffectiveAnalysisSettings): Record<string, unknown> {
  return settings.local.kind === 'on'
    ? { state: 'on', setIn: settings.setIn }
    : { state: 'off', code: settings.local.code, setIn: settings.setIn };
}

/**
 * Whether `Authorization: Bearer <token>` carries `expected`, compared over
 * every character whatever the first difference, so the time taken says
 * nothing about how much of a guess was right.
 */
export function bearerMatches(authorization: string | null, expected: string | undefined): boolean {
  if (expected === undefined || authorization === null) return false;
  const given = /^Bearer (.+)$/.exec(authorization)?.[1] ?? '';
  let difference = given.length ^ expected.length;
  for (let i = 0; i < expected.length; i += 1) {
    difference |= expected.charCodeAt(i) ^ given.charCodeAt(i % Math.max(1, given.length));
  }
  return difference === 0;
}

/**
 * What `asked` settles to, or `undefined` once `waitMs` has gone by — the
 * asking goes on, so the next lookup finds the link made (#875).
 */
async function voiceInviteWithin<T>(asked: Promise<T>, waitMs: number): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), waitMs);
  });
  try {
    return await Promise.race([asked, late]);
  } finally {
    clearTimeout(timer);
  }
}

export async function startInstance(options: InstanceOptions): Promise<StartedInstance> {
  const { log } = options;
  /**
   * #2855: `.env` was copied from the template and its address never set. An
   * example address is NO address: the instance runs as it does with none —
   * no accounts, and no keys, card or emergency kit bound to a name that is
   * not its own (the keys' wrap binds the origin, so keys made for the
   * example would be unreadable once the address is corrected). The setup
   * page says what to set, and takes no code (below).
   */
  const exampleOrigin = isTemplateOrigin(options.server.origin);
  const server: ServerConfig = exampleOrigin ? { ...options.server, origin: null } : options.server;
  // #3918: the `required` sign-up asks every new rider for an address it
  // must mail, so with no mailer it would refuse every sign-up. Refused here,
  // before anything is opened, with what to set.
  if (options.config.usernames === 'required' && server.mail === undefined) {
    throw new InstanceRefusal(USERNAMES_REQUIRED_WITHOUT_MAIL);
  }
  const now = options.now ?? (() => Date.now());
  // #2604: what the owner's Status counts its uptime from.
  const startedAt = now();
  // #2614: this process's problem lines, kept in memory for the owner's
  // Operate area from the first line it writes — and gone when it stops.
  const problems = createRecentProblems(now);
  keepProblems(log, problems);
  const path = server.databasePath;
  await mkdir(dirname(path), { recursive: true });

  const initial = await migrationState(path);
  const refused = refusalFor(initial, path);
  if (refused !== undefined) throw new InstanceRefusal(refused);
  // #3913 (ADR 0109 D-2, D-7): the X-Wing start check. An instance that holds
  // a hybrid key and has no WebCrypto MLKEM768-X25519 does not start, nor does
  // one whose operator refuses `v: 1` and that cannot hold such a key. One that
  // has never made a hybrid key and lacks the algorithm goes on sealing
  // classically, and says why.
  const xwing = await xwingAvailable();
  const refuseClassical = server.sealedRefuseV1 === true;
  const hybridRefusal = hybridStartRefusal({
    holdsHybridKey: initial === 'at-head' && (await holdsHybridKeyAt(path)),
    xwing,
    refuseClassical,
    keyed: server.secretKey !== undefined && server.origin !== null,
  });
  if (hybridRefusal !== undefined) throw new InstanceRefusal(hybridRefusal);
  if (!xwing) {
    logEvent(log, 'instance-keys', {
      state: 'no-hybrid-algorithm',
      keysProblem: NO_HYBRID_ALGORITHM_SENTENCE,
    });
  }
  /** The day's counts of classical sealed requests and probes (D-7), for `/metrics`. */
  const sealedVersions = new SealedVersionCounts(now);

  let store: SqlStore | undefined;
  let identity: Identity | undefined;
  let history: History | undefined;
  let analysisModel: ModelConnection | undefined;
  let analysisJobs: AnalysisJobs | undefined;
  let hostedSettings: HostedSettings | undefined;
  /** #3513: the hosted instance's AI allowance, once the store is open. */
  let hostedAllowance: HostedAllowance | undefined;
  /** #4002: the shared key's credit, in Share mode only. */
  let sharedCredit: SharedCredit | undefined;
  let tactics: Tactics | undefined;
  let sidePose: SidePose | undefined;
  let routing: InstanceRouting | undefined;
  /** The analysis's and the routing's limiters (#4469), swept with the identity's. */
  let riderLimiters: RateLimiters | undefined;
  let jobsRecovered: Promise<void> = Promise.resolve();
  let hostedKeyReported: Promise<void> = Promise.resolve();
  let instanceKeys: InstanceKeys | undefined;
  let keysMaintained: Promise<void> = Promise.resolve();
  let keysTimer: ReturnType<typeof setTimeout> | undefined;
  // Imported once, non-extractable; a failed import is no secret at all.
  const secretKey: Promise<SecretKey | undefined> =
    server.secretKey === undefined
      ? Promise.resolve(undefined)
      : importSecretKey(server.secretKey).catch(() => undefined);
  let rooms: Rooms | undefined;
  /** What the owner's Rooms reads and ends with (#2612), once there are rooms. */
  let operateRooms: OperateRoomSources | undefined;
  let voice: RoomVoice | undefined;
  let voiceModeration: VoiceModeration | undefined;
  let voiceReady: Promise<void> = Promise.resolve();
  let sync: Sync | undefined;
  let segments: Segments | undefined;
  let events: Events | undefined;
  /** Stops the rate-limit sweeps, once an identity exists to sweep (#892). */
  let stopSweeping = (): void => undefined;
  let stopCheckingRoomSessions = (): void => undefined;
  let stopCheckingEvents = (): void => undefined;
  // #2610: the owner's tool check, ended when the instance stops.
  const operateStopped = new AbortController();
  let stopRetrying = (): void => undefined;
  let admin: Admin | undefined;
  let stopAdmin = (): void => undefined;
  /**
   * #2784 (ADR 0080 D-1): the first-run setup wizard runs where the owner can
   * claim the instance from it — a loopback port, an origin (accounts), and no
   * OYL_INSTANCE_OWNER_KEY, which makes the setup done from the first start.
   * Whether it is still OPEN is the database's, read on every request.
   */
  const setupOn =
    server.adminLoopbackPort !== undefined &&
    server.origin !== null &&
    options.config.moderators.owner === undefined;
  /**
   * #2855: where the setup would have run but the address is the template's
   * example, its paths answer the page that says what to set, and no setup
   * code is made. Its page is made once the loopback listener is up (below).
   */
  const setupRefused =
    exampleOrigin &&
    options.config.moderators.owner === undefined &&
    server.adminLoopbackPort !== undefined;
  let setup: Setup | undefined;
  /** Whether this start voided a claim code the process before it showed (#2858). */
  let claimCodesVoidedAtStart = false;
  let stopSetup = (): void => undefined;
  /** The start's own operator-log entries and the setup code, written once the store is open. */
  let startWritten: Promise<void> = Promise.resolve();
  let stopping = false;
  const counters = new HttpCounters();
  // #3734: the mailer's counters, only where the operator configured one.
  const mailCounters = server.mail === undefined ? undefined : new MailCounters();
  // #5124: the owner's phone alerts, only where there is a secrets folder to hold a topic.
  const phoneCounters =
    options.secretsDirectory === undefined ? undefined : new PhoneAlertCounters();
  let phoneAlerts: PhoneAlerts | undefined;
  let phoneAlertsReady: Promise<void> = Promise.resolve();
  let stopPhoneAlerts = (): void => undefined;

  // #5130: who a *Join* let in to an event's room. In memory, and nowhere else.
  const eventAdmissions = createEventAdmissions(now);

  // #5131: the events whose places are kept back now, as the store last said.
  let keptBack: readonly ReservedEvent[] = [];
  const readKeptBack = async (from: SqlStore): Promise<void> => {
    const at = Math.floor(now() / 1000);
    keptBack = (await from.listEventsKeptBack(at, at + KEPT_BACK_SECONDS)).map((event) => ({
      roomId: event.roomId ?? undefined,
      seats: event.seats,
    }));
  };

  const lookup = async (roomId: string): Promise<RoomLookup> => {
    if (store === undefined) return { kind: 'unknown' };
    const room = await store.getRoom(roomId);
    if (room === undefined) return { kind: 'unknown' };
    // #784: a rider's room that is over is never opened again — its route is
    // gone, and a group ride that closed would otherwise reopen empty.
    const made = await store.getPrivateRoom(roomId);
    if (made !== undefined && made.closedAt !== null) return { kind: 'ended' };
    const course = await store.getRoomCourse(roomId);
    // The owner's ruling of 2026-09-30: a rider's room is started by its
    // creator alone; a room an operator opened has none (`RaceStarter`).
    const plan = planFor(
      room,
      course,
      made === undefined
        ? 'any-seated-rider'
        : { creator: (await store.getRoomCreator(roomId)) ?? null },
      // #5130: an event's room starts by its clock, whoever is in it.
      made?.eventId == null || made.startsAt === null ? undefined : made.startsAt * 1000,
    );
    const started = course?.raceStartedAt !== null && course?.raceStartedAt !== undefined;
    if (plan === undefined) return started ? { kind: 'ended' } : { kind: 'unknown' };
    const timed =
      plan.countdownMs === null && options.defaultCountdownMs !== undefined
        ? { ...plan, countdownMs: options.defaultCountdownMs }
        : plan;
    // #875: a rider's PRIVATE room has a voice link where the operator turned
    // voice on — never a public one, which waits for account linking (spike
    // 0018 Q1), and never a room an operator opened. It goes to the worker in
    // the plan and to a rider only in the welcome, after admission.
    let invite: string | undefined;
    // Nor is there one for an event (#5130): its riders do not know each other.
    if (
      voice !== undefined &&
      made !== undefined &&
      made.eventId === null &&
      room.visibility === 'private'
    ) {
      const roomVoice = voice;
      const stored = store;
      // A room can be over between the read above and its channel being made:
      // `over()`'s close then found nothing held, and the late channel would
      // be held for good, since the voice sweep skips held channels. So once
      // Discord has answered, the room is read again, and a room that is over
      // has its channel closed here, whether or not this socket still waits.
      // A close committed after this read finds the channel held, and
      // `over()` deletes it itself. A read that fails says nothing either
      // way, so the channel is closed then too: nothing else would (#2168).
      const asked = roomVoice
        .inviteFor(roomId, plan.capacity ?? DEFAULT_ROOM_CAPACITY)
        .then(async (link) => {
          if (link === undefined) return undefined;
          let open: boolean;
          try {
            open = (await stored.getPrivateRoom(roomId))?.closedAt === null;
          } catch (error) {
            await roomVoice.close(roomId);
            throw error;
          }
          if (open) return link;
          await roomVoice.close(roomId);
          return 'ended' as const;
        });
      const answer = await voiceInviteWithin(
        asked,
        options.voiceInviteWaitMs ?? VOICE_INVITE_WAIT_MS,
      );
      if (answer === 'ended') return { kind: 'ended' };
      // #2168: no link — the wait gave up first, or Discord gave none — and
      // the room may have ended while this socket waited: it is read again,
      // so a socket is never welcomed into a room that is over.
      if (answer === undefined && (await stored.getPrivateRoom(roomId))?.closedAt !== null) {
        return { kind: 'ended' };
      }
      invite = answer;
    }
    const planned = invite === undefined ? timed : { ...timed, voiceInvite: invite };
    // Live on a worker, it is rejoined there; on none, the router refuses it.
    return started ? { kind: 'started', plan: planned } : { kind: 'open', plan: planned };
  };

  const router: RoomRouter = new RoomRouter({
    workers: server.roomWorkers,
    worker: {
      compression: server.compression,
      maxBufferedBytes: server.maxBufferedBytes,
      pingIntervalMs: server.pingIntervalMs,
      helloDeadlineMs: server.helloDeadlineMs,
    },
    // #3749: the operator's ceilings, each none unless set.
    ceilings: server.roomCeilings,
    // #5131 (ADR 0128 D-1.8): only where upcoming group rides are on.
    reserved: () => keptBack,
    oneSeatEach: options.config.legal.events,
    lookup,
    admit: async (roomId, ticket, socketId) => {
      // Before the wait, as `roomSessions.admit` does: a socket gone meanwhile
      // is then not written down as one that is here.
      eventAdmissions.arriving(socketId);
      let admission;
      try {
        admission = await identity?.roomSessions.admit(roomId, ticket, socketId);
        return admission;
      } finally {
        eventAdmissions.connected(socketId, admission?.athleteId, roomId);
      }
    },
    onSocketSeated: (socketId) => identity?.roomSessions.seated(socketId),
    onSocketGone: (socketId) => {
      identity?.roomSessions.left(socketId);
      eventAdmissions.left(socketId);
    },
    // #3793: whose ticket a socket's rejoin token stands for, before its hello.
    rejoiner: (roomId, rejoinToken) => identity?.rejoinerOf(roomId, rejoinToken),
    onResult: async (roomId, result) => {
      await store?.putResult({ roomId, ...result });
    },
    // #789: a plausibility flag is a report the room files.
    onFlag: async (roomId, flag) => {
      await identity?.moderation.fileFlag(
        roomId,
        flag.athleteId,
        {
          durationSeconds: flag.durationSeconds,
          ceilingWattsPerKilogram: flag.ceilingWattsPerKilogram,
        },
        flag.tick,
      );
    },
    onRaceStarted: async (roomId) => {
      await store?.markRaceStarted(roomId, Math.floor(now() / 1000));
    },
    // #785: a race's result may be read from here, and not before.
    onRaceFinished: async (roomId) => {
      await store?.markRaceFinished(roomId, Math.floor(now() / 1000));
    },
    // #784: a room that is over lets its route go.
    onRoomClosed: async (roomId, phase) => {
      await rooms?.roomLetGo(roomId, phase);
    },
    ready: (): boolean => store !== undefined && router.healthy(),
    event: (event, detail) => {
      logEvent(log, event, detail);
    },
  });
  await router.start();

  const probes: InstanceProbes = {
    ready: () =>
      assessReadiness({
        database: async () => {
          if (store === undefined) return false;
          await store.getRoom('');
          return true;
        },
        migrations: () => migrationState(path),
        rooms: () => router.healthy(),
      }),
    ...(server.metrics && server.metricsToken !== undefined
      ? {
          metrics: async (authorization: string | null) => {
            if (!bearerMatches(authorization, server.metricsToken)) return undefined;
            const workers = await router.metrics();
            const spend = await hostedAllowance?.numbers();
            return renderMetrics(
              workers,
              counters,
              {
                ceilings: router.ceilings(),
                counts: router.counts(),
                refusals: router.refusals(),
              },
              mailCounters,
              server.origin === null ? undefined : sealedVersions.numbers(),
              spend === undefined || sharedCredit === undefined
                ? spend
                : { ...spend, noCredit: sharedCredit.refusals() },
              phoneCounters,
            );
          },
        }
      : {}),
    startRoom: async (roomId, athleteId) =>
      (await router.startRoom(roomId, athleteId)) ? 'started' : 'not_found',
    seatOf: (roomId, riderId) => router.seatOf(roomId, riderId),
    removeFromRoom: async (roomId, athleteId) => {
      // #5131: an event may have opened another room since the one named.
      const open = await store?.getOpenRoomOfSameEvent(roomId);
      if (open !== undefined) await router.removeFromRoom(open, athleteId);
      return router.removeFromRoom(roomId, athleteId);
    },
    // #876: a removal and a ban reach the room's Discord voice, where there is any.
    afterRoomRemoval: async (removal) => {
      await voiceModeration?.afterRemoval(removal);
    },
    afterSuspension: async (suspension) => {
      await voiceModeration?.afterSuspension(suspension);
    },
  };

  const handlerOptions = {
    config: options.config,
    version: options.version,
    notices: options.notices,
    log,
    probes,
    observe: (route: string | null, status: number, code: string | undefined) => {
      counters.observe(route, status, code);
    },
  };
  // Until the store is open the handler has no accounts; it is replaced, not
  // mutated, once it does, so no request ever sees half of either.
  let handler: Handler = createHandler(handlerOptions);
  // The handler itself answers `/admin` as a missing route where this listener
  // has no admin pages: with Funnel on (#2805, ADR 0079 D-3) and on the hosted
  // instance (#5122, ADR 0130 D-2.2). Nothing is decided in front of it.
  const listening = await listen((request, client) => handler(request, client), {
    host: options.config.host,
    port: options.config.port,
    clientAddressHeader: options.config.clientAddressHeader,
    trustedProxies: options.config.trustedProxies,
  });
  // #2643 (ADR 0069 D-5): the admin pages' loopback listener, when the
  // operator set its port. It answers `/admin` and nothing else, marks every
  // request it reads `loopback` itself, believes no client-address header,
  // and closes a connection from a trusted proxy — cloudflared — unread.
  // #2784 (ADR 0080 D-1): and with the admin pages off while the first-run
  // setup can run, for `/setup` alone; the handler answers `/admin` there
  // only with the admin pages on, and `/setup` only while the setup is open.
  const adminLoopback =
    (server.adminPages || setupOn || setupRefused) && server.adminLoopbackPort !== undefined
      ? await listen(
          async (request, client) => {
            const pathname = new URL(request.url).pathname;
            const response =
              isAdminPath(pathname) || isSetupPath(pathname)
                ? await handler(request, client)
                : errorResponse('not_found');
            // #5122: a person's browser is told in the pages' own look; anything else, in JSON.
            return response.status === 404 &&
              (request.method === 'GET' || request.method === 'HEAD') &&
              response.headers.get('content-type')?.startsWith('application/json') === true &&
              asksForAPage(request.headers.get('accept'))
              ? standaloneAnswer(NOTHING_HERE, 404)
              : response;
          },
          {
            host: options.config.host,
            port: server.adminLoopbackPort,
            clientAddressHeader: null,
            trustedProxies: [],
            listener: 'loopback',
            refusePeers: options.config.trustedProxies,
            // #3815: and, when the operator named any, every peer but those.
            admitPeers: server.adminLoopbackPeers,
          },
        )
      : undefined;
  // #3015: the port the loopback listener holds, read back from it: the operator's
  // own, or the one the system chose when a test asked for 0. Every page, code and
  // log line that names the setup's address is told this one.
  const boundLoopback = adminLoopback?.server.address();
  const loopbackPort =
    typeof boundLoopback === 'object' && boundLoopback !== null ? boundLoopback.port : undefined;
  if (setupRefused && loopbackPort !== undefined) {
    setup = createExampleAddressSetup({ port: loopbackPort, name: options.config.name });
  }
  if (exampleOrigin) {
    // Said at every such start, with where the page that explains it is, when there is one.
    logEvent(
      log,
      EXAMPLE_ADDRESS_LOG_EVENT,
      setupRefused && loopbackPort !== undefined ? { open: setupAddress(loopbackPort) } : {},
    );
  }
  // #3882: an Expires that has already passed starts all the same; the file
  // answers 404, and this says so, once, naming the variable to renew.
  if (options.config.securityTxt !== null) {
    securityTxtExpired(options.config.securityTxt, now(), log);
  }
  // Nothing catches what a listener throws, and this process holds every
  // room: the router's `upgrade` does not throw, and if it ever does the cost
  // is this one socket. Nothing is logged of a request that got no further.
  listening.server.on('upgrade', (request, socket, head) => {
    try {
      if (!router.upgrade(request, socket, head)) socket.destroy();
    } catch {
      socket.destroy();
    }
  });

  const open = (): void => {
    store = openServingStore(path);
    // The history index (#835, ADR 0040). Off, and saying why, when no local
    // embedding model is configured; the rest of the instance does not care.
    const settings = options.config.history;
    history = createHistory({
      store,
      embedder:
        settings.kind === 'on'
          ? createOllamaEmbedder({
              settings: settings.embedding,
              resolve: options.resolve ?? systemResolver,
            })
          : undefined,
      log,
      now,
    });
    logEvent(
      log,
      'history-index',
      settings.kind === 'on'
        ? { state: 'on', model: settings.embedding.model }
        : { state: 'off', code: settings.code },
    );
    // The analysis model (#1096, ADR 0046 D-9 source 1): off, and saying why,
    // when no local model is configured. Its address is checked again on
    // every turn (`analysis/model.ts`); no model name is logged.
    const analysis = options.config.analysis;
    analysisModel =
      analysis.kind === 'on'
        ? createLocalModel({ settings: analysis, resolve: options.resolve ?? systemResolver })
        : undefined;
    logEvent(
      log,
      'analysis-model',
      analysis.kind === 'on' ? { state: 'on' } : { state: 'off', code: analysis.code },
    );
    // #2609: and, when the operator's settings row sets the model, what it gives.
    const settingsAtOpen = store;
    void settingsAtOpen
      .getAnalysisSetting()
      .then((row) => {
        const settings = effectiveAnalysisSettings(row, options.config);
        if (settings.setIn === 'app') logEvent(log, 'analysis-model', analysisModelLine(settings));
      })
      .catch((error: unknown) => {
        logUnhandled(log, null, error);
      });
    // The picture model (#1106): off unless the operator named one. No model name is logged.
    logEvent(
      log,
      'picture-model',
      options.config.pictures.kind === 'on'
        ? { state: 'on' }
        : { state: 'off', code: options.config.pictures.code },
    );
    // The routing engine (#2008): off unless the operator named one. Never its address.
    logEvent(
      log,
      'routing',
      options.config.routing.kind === 'on'
        ? { state: 'on' }
        : { state: 'off', code: options.config.routing.code },
    );
    // The hosted model key (#1097): whether one is held, and whether this
    // secret opens it. A key that will not open — a restore onto a box with
    // another secret — is SAID, never a crash: the hosted source is then
    // unavailable, and the local model, or none, is all there is. Never the
    // key, its URL or its model.
    const opened = store;
    hostedKeyReported = (async () => {
      const state = await hostedKeyState(opened, await secretKey);
      logEvent(log, 'hosted-model-key', {
        state: state.kind,
        ...(state.kind === 'unreadable' ? { hostedKeyProblem: HOSTED_KEY_UNREADABLE } : {}),
        ...(state.kind === 'no-secret' ? { hostedKeyProblem: HOSTED_KEY_NO_SECRET } : {}),
      });
    })().catch((error: unknown) => {
      logUnhandled(log, null, error);
    });
    // The instance's own keys (#1189, ADR 0047 D-5): made on the first start
    // with a secret, rotated, re-signed and pruned by the one rule
    // `keys/instance-keys.ts` states — run now, before `/v1/instance/keys`
    // answers (it waits on this first pass), and again whenever the rule
    // says the next step falls due, by the box's clock. A pass holds the key
    // lease while it writes, so an operator's `instance-key` command and this
    // timer are never two writers at once (#1203); a pass that finds the
    // lease held tries again in a few seconds. No secret: no keys, and it
    // says so.
    const keys = createInstanceKeys({
      store,
      secret: server.secretKey,
      origin: server.origin,
      now: () => Math.floor(now() / 1000),
      log,
      // #3913: X-Wing, and the early-refuse setting's first hybrid key.
      xwing,
      ensureHybrid: refuseClassical && xwing,
    });
    instanceKeys = keys;
    const maintainKeys = async (): Promise<void> => {
      if (stopping) return;
      let wakeInSeconds = KEYS_RETRY_SECONDS;
      let busy = false;
      try {
        const done = await keys.maintain();
        logEvent(log, 'instance-keys', {
          state: 'ready',
          made: done.made,
          rotated: done.rotated,
          signed: done.signed,
          deleted: done.deleted,
        });
        wakeInSeconds = done.nextDueAt - Math.floor(now() / 1000);
      } catch (error) {
        if (error instanceof InstanceKeysUnavailable) {
          logEvent(log, 'instance-keys', { state: error.code, keysProblem: error.message });
          busy = error.code === 'busy';
          if (!busy && error.code !== 'unreadable') return;
        } else {
          logUnhandled(log, null, error);
        }
      }
      if (stopping) return;
      const delayMs = busy
        ? (options.keysBusyRetryMs ?? KEYS_BUSY_RETRY_MS)
        : 1000 * Math.min(KEYS_RETRY_SECONDS, Math.max(1, wakeInSeconds));
      keysTimer = setTimeout(() => {
        keysMaintained = maintainKeys();
      }, delayMs);
      keysTimer.unref();
    };
    keysMaintained = maintainKeys();
    if (server.origin !== null) {
      identity = createIdentity({
        store,
        origin: server.origin,
        eventAdmits: (athleteId, eventId) => eventAdmissions.holds(athleteId, eventId),
        ...identitySettings(options.config),
        now,
        // #2784 (ADR 0080 D-3): no stranger's account before the owner claims it.
        refuseWhileUnclaimed: setupOn,
        // #3743: where a queued mail's unexpected failure is logged.
        log,
        // #3781: a mail the full queue dropped, counted in /metrics.
        ...(mailCounters === undefined
          ? {}
          : {
              onMailDropped: () => {
                mailCounters.dropped += 1;
              },
            }),
        // #3734: email recovery, only where the operator configured SMTP;
        // without it every email-recovery route answers `not_found`.
        ...(server.mail === undefined || mailCounters === undefined
          ? {}
          : {
              emailRecovery: createSmtpMailer({
                settings: server.mail,
                budget: store,
                log,
                counters: mailCounters,
                now,
              }),
            }),
      });
      // #1195: sync (#37, #38, #776, #35), and ONLY where the instance holds
      // keys. Every sync route is sealed-only (ADR 0047 D-7, the owner's D-14
      // Q7 ruling: "ships sealed only"), and an instance with no keys seals
      // nothing (`handler.ts` §`sealsRoutes`) — so a keyless instance handed
      // a sync would serve it in plaintext. With no keys, every sync route
      // answers `unavailable`, as it did before this. The files go in the
      // blob directory's own `objects/` tree, which `operator backup` copies.
      const syncIndexed = history;
      const people = identity;
      // #331: whom a ghost is shown as — the choke point first, then the
      // public projection, exactly as a room names its riders below.
      const nameFor = async (viewerId: string, subjectId: string): Promise<string | undefined> => {
        if (!(await people.moderation.canSee(viewerId, subjectId))) return undefined;
        const profile = await people.profile(subjectId);
        return profile.ok ? profile.value.displayName : undefined;
      };
      sync = keys.configured
        ? createSync({
            store,
            blobs: createDiskBlobStore(server.blobsPath),
            now,
            itemStored: () => {
              syncIndexed.schedule();
            },
            ghostRider: nameFor,
            // #4318: the operator's limits on each rider; unset, none.
            ...(options.config.riderLimits === undefined
              ? {}
              : { limits: options.config.riderLimits }),
          })
        : undefined;
      // #68: published segments and their boards, beside sync and for its
      // reason — every route is sealed-only, and a keyless instance seals
      // nothing, so there they answer `unavailable`.
      segments = keys.configured ? createSegments({ store, now }) : undefined;
      // #874: a Discord voice channel per private room, only where the
      // operator configured their own bot and server. Off — no RoomVoice at
      // all — otherwise, and a room works exactly as it did. Its token goes
      // to Discord in a header and nowhere else (`voice/discord.ts`).
      voice =
        server.discord === undefined
          ? undefined
          : createRoomVoice({
              discord: createDiscordClient({
                settings: server.discord,
                version: options.version,
                now,
                ...(options.discordFetch === undefined ? {} : { fetch: options.discordFetch }),
              }),
              log,
            });
      const roomsVoice = voice;
      const voiceStore = store;
      voiceModeration =
        voice === undefined
          ? undefined
          : createVoiceModeration({
              voice,
              tell: (roomId, invite, withheldFrom) => {
                router.setVoiceInvite(roomId, invite, withheldFrom);
              },
              isMember: (roomId, athleteId) => voiceStore.isRoomMember(roomId, athleteId),
              record: (entry) => voiceStore.logVoiceAction(entry),
              now,
              log,
            });
      // #784, #785: riders' rooms. Their routes are kept apart from the
      // synced files — under the blob directory's `rooms/` — and live only as
      // long as their room (`rooms/rooms.ts`), so a backup does not carry them.
      rooms = createRooms({
        store,
        routes: createDiskBlobStore(join(server.blobsPath, 'rooms')),
        nameFor,
        now,
        // #788: public rooms only where the operator turned them on — off by
        // default — and only for an athlete #775's predicate accepts.
        publicRooms: options.config.legal.publicRooms,
        eventAdmits: (athleteId, eventId) => eventAdmissions.holds(athleteId, eventId),
        eligible: async (caller) => {
          const held = await people.account(caller);
          return held.ok && held.value.publicRooms.eligible;
        },
        ...(roomsVoice === undefined ? {} : { voice: roomsVoice }),
        ...(options.roomId === undefined ? {} : { roomId: options.roomId }),
        full: () => router.roomsFull(),
        // #4318: the operator's rooms a day per rider; unset, none.
        ...(options.config.riderLimits?.roomsPerDay === undefined
          ? {}
          : { roomsPerDay: options.config.riderLimits.roomsPerDay }),
      });
      // #2612: the owner's Rooms, from the workers, ended through the router.
      operateRooms = {
        live: () => router.roomSummaries(),
        end: (roomId, commit) => router.endRoom(roomId, commit),
        rooms,
        nameFor,
      };
      // The identity's rate limits hold internet addresses; the privacy
      // policy says for at most an hour. Each window's keys are forgotten on
      // the boundary it ends on, whether or not anybody asks again (#892).
      // The rooms' join limit is keyed by address too (#784), under the same
      // promise, so ONE sweep runs both, on every boundary either's windows end
      // — and since #4469 the analysis's and the routing's limits too, once
      // they are made (below).
      const swept = identity;
      const roomsSwept = rooms;
      // #784: rooms that are over and that no worker closed — nobody riding a
      // day after they were made, a race a restart interrupted, a creator who
      // is gone — end here and let their routes go. Once now, for whatever a
      // restart left, and every ten minutes after.
      const endRooms = (): Promise<void> | undefined => {
        void roomsSwept
          .sweep({
            claim: (roomId) => router.claimForEnding(roomId),
            release: (roomId) => router.releaseEnding(roomId),
          })
          .catch((error: unknown) => {
            logEvent(log, 'rooms-sweep-failed', {
              error: error instanceof Error ? error.name : 'unknown',
            });
          });
        // #874: and every voice channel of ours that no open room holds —
        // what a restart, or a delete Discord refused, left behind.
        return roomsVoice?.sweep().then(() => undefined);
      };
      // Voice asks Discord about its server first; its sweep waits for that.
      const voiceStarted = roomsVoice?.start();
      const voiceSwept = endRooms();
      voiceReady = Promise.all([voiceStarted, voiceSwept]).then(() => undefined);
      const stopEndingRooms = sweepOnBoundaries(
        {
          periodMs: ROOM_SWEEP_PERIOD_MS,
          run: () => {
            void endRooms();
          },
        },
        options.sweepTimers,
      );
      // #1095: analysis jobs, on the accounts' sessions. Off — every start
      // `analysis_off` — while the instance has no model and no secret to hold
      // a hosted key under. A job a stopped instance left unended is failed `interrupted`
      // before any new one is queued, and is never run again.
      const reading = store;
      // #3512 (ADR 0105 D-6.1, D-6.7): on the hosted instance, with Share
      // mode on, a JOB of a rider with no key of their own runs on the
      // operator's one key. Only the job sources read it; a picture stays on
      // the rider's own key.
      const shared = options.config.shareModelKey === true;
      // #3513: a JOB's key. Where the project's key is metered, it is opened
      // only for a job holding a reservation on it; `jobKeyHolder` decides
      // whose key it is, here and in the admission below alike.
      const metered = options.config.allowance !== undefined;
      // #1199: a PICTURE's key — the athlete's OWN, the one they stored, or the
      // operator's one key for the operator's own account, and never anybody
      // else's. #3513: where the project's key is metered, never that key, the
      // operator's own account included: a picture is not counted against it.
      const hostedKey = async (athleteId: string): Promise<HostedKeyState> =>
        pictureHostedKeyState(reading, await secretKey, athleteId, metered);
      // #4002: whether the shared key's service said it has no credit left.
      const credit = shared ? createSharedCredit({ now, log }) : undefined;
      sharedCredit = credit;
      // #3513 (ADR 0105 D-6.4): a job on the project's key — the operator's
      // one key, while no key of the rider's own is held — is admitted
      // against the rider's quota and the month's ceiling before it is
      // queued. Unset on a self-hosted instance: nothing is metered.
      const allowance = createHostedAllowance({
        settings: options.config.allowance,
        store,
        // #3512: the operator's key serves other riders only in Share mode.
        onProjectKey: async (athleteId) =>
          (await jobKeyHolder(reading, athleteId, shared)).on === 'project',
        now,
        ...(credit === undefined ? {} : { credit }),
        // #3991: a release that fails is said.
        log,
      });
      const jobKey = async (athleteId: string, jobId?: string) =>
        jobHostedKeyState(
          reading,
          await secretKey,
          athleteId,
          jobId,
          metered
            ? {
                hasHostedAiReservation: (who, job) => reading.hasHostedAiReservation(who, job),
                release: (who, job) => allowance.release(who, job),
              }
            : undefined,
          shared,
          credit?.mayUse,
        );
      const local = analysisModel;
      // #1229: the agent's history tool searches the index this instance keeps.
      const indexed = history;
      // #2609: the operator's analysis settings, the row over `.env`, read for
      // EVERY job — so a change from the app or the CLI applies to the next
      // job with no restart, and a job already running keeps the connection
      // it began with. The switch for other riders covers the local model
      // only; the operator is the athlete of OYL_INSTANCE_OWNER_KEY (Q9).
      const resolve = options.resolve ?? systemResolver;
      const roles = identity.moderation;
      const forJob = async (athleteId: string): Promise<SourcesForJob> => {
        const settings = effectiveAnalysisSettings(
          await reading.getAnalysisSetting(),
          options.config,
        );
        const operator = (await roles.roleOf(athleteId)) === 'owner';
        const model = settings.local;
        return {
          // No row setting the model: the connection built at start, as before.
          local: () =>
            settings.setIn !== 'app'
              ? local
              : model.kind === 'on'
                ? createLocalModel({ settings: model, resolve })
                : undefined,
          localOffered: settings.offerLocal && (operator || settings.othersLocal),
          hostedOffered: settings.offerHosted,
        };
      };
      // What a hosted job's model is chosen from, and (#1251) what the test
      // question's is: one object, so the two pass the same gate.
      const sources: SourceOptions = {
        local,
        forJob,
        hostedKey: jobKey,
        ...(shared
          ? {
              // Whose key is shared, only. Whether a job may run on it is
              // `jobKey`'s alone (#4032): a job holding no reservation on
              // the project's key, such as one queued on the rider's own key
              // whose key is gone at run time, is refused there (ADR 0105
              // D-6.3, D-6.4).
              sharedOperatorKey: async () => (await reading.getHostedModelKey())?.athleteId,
            }
          : {}),
        // Q10 (#1199): the athlete's own recorded consent, naming an origin.
        recordedConsent: async (athleteId) => (await reading.getHostedConsent(athleteId))?.origin,
        // #1223: every hosted request masked by the athlete's own guard (#1101).
        guard: (athleteId) => readMaskingGuard(reading, athleteId),
        behindMasking: (key, guard, record) =>
          // #4002: used for the project's key alone, whichever job it runs.
          hostedBehindMasking(key, guard, options.hostedFetch, record, {
            request: options.config.sharedModelRequest,
            credit,
          }),
        // #1251: a hosted job refused for no consent or key, after another device
        // sent the list again, deletes it as a withdrawal does.
        refusedForNoConsentOrKey: forgetMaskingOnRefusal(store, now),
      };
      hostedAllowance = allowance;
      // #4469: the limits keyed by athlete id of the analysis and the routing,
      // made in one set that the identity's sweep runs too (below), so an id
      // goes when its window ends rather than on the athlete's next request.
      const limiters = createRateLimiters(now);
      riderLimiters = limiters;
      // #5129: upcoming group rides, where the operator turned them on and, for
      // the segments' reason, only where the instance holds keys.
      const eventStore = store;
      events =
        keys.configured && options.config.legal.events
          ? createEvents({
              store,
              now,
              limiters,
              admissions: eventAdmissions,
              saidAdult: async (caller) => {
                const held = await people.account(caller);
                return held.ok && held.value.adultConfirmedAt !== null;
              },
              full: () => router.noPlaceForEvent(),
              afterJoin: () => readKeptBack(eventStore),
            })
          : undefined;
      hostedSettings = createHostedSettings({
        limiters,
        store,
        secret: () => secretKey,
        now,
        sources,
        allowance,
        sharedKey: shared,
      });
      // #2709 (ADR 0071): model-chosen lap-race bot tactics, on the LOCAL model
      // only, as the settings offer it to this athlete now (the switch for
      // other riders included, D-5.5), under their own consent naming its
      // address. While a model race holds the slot, write-ups wait (D-6).
      const hold = createRaceHold({ now });
      const tacticsLocal = async (athleteId: string): Promise<TacticsLocal> =>
        tacticsLocalOf(
          effectiveAnalysisSettings(await reading.getAnalysisSetting(), options.config),
          (await roles.roleOf(athleteId)) === 'owner',
        );
      // #4004 (the owner's ruling of 2026-12-08): on the hosted instance in
      // Share mode, with a monthly allowance of minutes set, a rider the local
      // model is not offered to may have the AI pacer and AI bots on the
      // project's key — admitted, keyed, sourced and masked as a write-up is,
      // and only once their consent to the service names its origin. On every
      // other instance `shared` is false (ADR 0105 D-6.7), and this is absent.
      const rideMinutes = options.config.allowance?.rideMinutesPerMonth ?? 0;
      const tacticsHosted: TacticsHosted | undefined =
        shared && rideMinutes > 0
          ? {
              offered: async (athleteId) => {
                const settings = effectiveAnalysisSettings(
                  await reading.getAnalysisSetting(),
                  options.config,
                );
                if (!settings.offerHosted) return undefined;
                const holder = await jobKeyHolder(reading, athleteId, shared);
                if (holder.on !== 'project') return undefined;
                const address = hostedOriginOf(holder.row.url);
                const consent = await reading.getHostedConsent(athleteId);
                // Offered only under the rider's consent to the service, naming its origin,
                // and (#4075) for anyone but the key's holder, given to the shared key, as
                // `jobHostedKeyState` checks at use: a consent its use refuses is not
                // offered, and the rider is asked again.
                if (
                  address === undefined ||
                  !sameHostedOrigin(consent?.origin ?? '', address) ||
                  (holder.row.athleteId !== athleteId && consent?.shared !== true)
                ) {
                  return undefined;
                }
                return { address, model: holder.row.model };
              },
              admit: (athleteId, id) =>
                allowance.admit(athleteId, id, 'instance-hosted', 'ride-ai'),
              model: async (athleteId, id) => {
                const got = await modelForSource('instance-hosted', athleteId, sources, id);
                return got.ok ? got.model : undefined;
              },
              settle: (athleteId, id, spend) => allowance.settle(athleteId, id, spend),
            }
          : undefined;
      tactics = createTactics({
        limiters,
        store,
        origin: identity.origin,
        local: tacticsLocal,
        ...(tacticsHosted === undefined ? {} : { hosted: tacticsHosted }),
        hold,
        resolve,
        now,
        // #2836 (ADR 0081 D-5.2): one line a bot decision, figures and closed words only.
        logCall: (line) => {
          logEvent(log, 'tactics-call', { ...line });
        },
      });
      // #1106: a side-camera picture, shown to the local model the operator
      // named for pictures or to the hosted service the rider's OWN key is
      // for. Handed no store and no log: a picture is kept nowhere.
      const pictures = options.config.pictures;
      const looks = createSidePose({
        local:
          pictures.kind === 'on'
            ? createLocalPictureModel({
                settings: pictures,
                resolve: options.resolve ?? systemResolver,
                question: SIDE_POSE_PICTURE_QUESTION,
              })
            : undefined,
        hostedKey,
        hosted: (key) => hostedForPictures(key, options.hostedFetch),
        // #2175: half of any hour of the local picture model, an athlete.
        now,
      });
      sidePose = looks;
      // #2008: the route planner's roads and heights, from the routing engine
      // the operator named. With none, every request is `routing_off` and the
      // rider's planner draws straight lines. Handed no store: nothing is kept.
      const routingSettings = options.config.routing;
      routing = createRouting({
        limiters,
        engine:
          routingSettings.kind === 'on'
            ? createValhalla({
                endpoint: routingSettings.endpoint,
                resolve: options.resolve ?? systemResolver,
              })
            : undefined,
        log,
        now,
      });
      const jobs = createAnalysisJobs({
        limiters,
        store,
        engine: agentEngine({
          reads: store,
          history: indexed,
          sources,
          clock: { now },
          // #1741: what each hosted write-up sends, recorded before it is sent.
          sentLog: (athleteId, jobId) => sentRecorder(reading, athleteId, jobId, now),
        }),
        // #1243: a re-plan during the ride, on the same sources and the same reads.
        replan: replanEngine({ reads: store, sources, clock: { now } }),
        // A hosted model needs only a secret to hold a rider's own key under
        // (#1199): a rider who has none is refused `hosted_unavailable`.
        // #2609: a local model as the settings give it now.
        available: async () =>
          effectiveAnalysisSettings(await reading.getAnalysisSetting(), options.config).local
            .kind === 'on' || (await secretKey) !== undefined,
        // #1796: a hosted start names the service the rider's consent names.
        hostedConsent: sources.recordedConsent,
        // #3992: no re-plan goes to a hosted service, on any key, where the operator says so.
        refuseHostedReplans: server.refuseHostedReplans,
        // #2609: a source the settings do not offer this athlete is refused at
        // the start, as the run's own gate would refuse it.
        offered: async (athleteId, source) => {
          const now = await forJob(athleteId);
          return source === 'instance-local'
            ? now.localOffered && now.local() !== undefined
            : now.hostedOffered;
        },
        now,
        log,
        heartbeatMs: server.analysisHeartbeatMs,
        // #2709: write-ups wait while a model race holds the slot; re-plans do not.
        hold,
        // #3991 (the Fable review of #3979): in Share mode, before any job is
        // admitted or run (each waits for `recover`), every consent to the
        // operator's key's origin of a keyless rider, but its holder's, that
        // was not given to the shared key is withdrawn, list and all. Share
        // mode switched on over a key already set then carries none over.
        // Tidying only (the Fable review of #3999): the shared key opens for
        // another rider on a consent given to it alone (`jobHostedKeyState`),
        // so a sweep that fails lets no stale consent through.
        allowance: shared
          ? {
              ...allowance,
              recover: async () => {
                await reading.withdrawUnsharedConsents(Math.floor(now() / 1000));
                return allowance.recover();
              },
            }
          : allowance,
      });
      analysisJobs = jobs;
      // Armed once every limiter of the three is made: each period is read here once.
      const stopRateLimitSweep = sweepOnBoundaries(
        {
          periodMs: sweepPeriodMs([
            { limit: 1, windowMs: swept.rateLimitSweepPeriodMs },
            { limit: 1, windowMs: roomsSwept.rateLimitSweepPeriodMs },
            { limit: 1, windowMs: limiters.periodMs() },
          ]),
          run: () => {
            swept.sweepRateLimits();
            roomsSwept.sweepRateLimits();
            limiters.sweep();
          },
        },
        options.sweepTimers,
      );
      jobsRecovered = jobs.recover().then(
        () => undefined,
        (error: unknown) => {
          logUnhandled(log, null, error);
        },
      );
      // Ended jobs go seven days after they ended (the owner's Q5 ruling), and
      // the start limit's ended windows with them: once now, and every hour.
      const sweepJobs = (): void => {
        // #2175: the picture model's ended hour goes with them, on the same hour.
        looks.sweep();
        void jobs.sweep().catch((error: unknown) => {
          logUnhandled(log, null, error);
        });
      };
      sweepJobs();
      const stopSweepingJobs = sweepOnBoundaries(
        { periodMs: ANALYSIS_SWEEP_PERIOD_MS, run: sweepJobs },
        options.sweepTimers,
      );
      // #1381: a closed notice's notifier details go six months after its
      // decision, and an undecided one's twelve months after receipt (#1923;
      // the owner's rulings of 2026-10-30): once now, for whatever fell due
      // while the instance was stopped, and every hour after.
      const moderation = identity.moderation;
      const eraseNoticeDetails = (): void => {
        void moderation.eraseExpiredNoticeDetails().catch((error: unknown) => {
          logUnhandled(log, null, error);
        });
      };
      eraseNoticeDetails();
      const stopErasingNoticeDetails = sweepOnBoundaries(
        { periodMs: NOTICE_RETENTION_SWEEP_PERIOD_MS, run: eraseNoticeDetails },
        options.sweepTimers,
      );
      // #3743: a notice of recovery the day's mail budget refused is owed in
      // the store; once now, for whatever a restart left, and every hour
      // after, so it goes at the latest in the next UTC day's first hour.
      // With SMTP off too (#3781): nothing is sent then, but a notice past
      // its age limit is still deleted, so switching mail off cannot keep an
      // address in the store for good.
      const owing = identity;
      owing.sendOwedNotices();
      const stopSendingOwedNotices = sweepOnBoundaries(
        { periodMs: OWED_NOTICE_PERIOD_MS, run: () => owing.sendOwedNotices() },
        options.sweepTimers,
      );
      const { roomSessions } = identity;
      // #5130: `event-cancel` runs in a process of its own, so this one looks.
      const eventsOn = events !== undefined;
      const eventRooms = rooms;
      /** One that fails is tried again next time, and keeps no other from being done. */
      const attempt = (work: () => Promise<unknown>): Promise<unknown> =>
        work().catch((error: unknown) => logUnhandled(log, null, error));
      /**
       * Events no room was made for, which had a place when they were asked
       * about, and when each ends. Forgotten then, and not when one is missing
       * from a round: a clock put back takes it out of one and into the next.
       */
      const hadAPlace = new Map<string, number>();
      /**
       * #5131: an event that waited for a place as long as it may, and has
       * none, is over. Each is asked about once, so one that had a place and
       * that nobody joined is not over because the instance filled up later.
       */
      const endNeverOpened = async (at: number): Promise<void> => {
        const never = await eventStore.listEventsNeverOpened(at, at - WAITS_FOR_ROOM_SECONDS);
        for (const [eventId, endsAt] of hadAPlace) if (endsAt <= at) hadAPlace.delete(eventId);
        for (const { eventId, endsAt } of never) {
          if (hadAPlace.has(eventId)) continue;
          if (router.noPlaceForEvent()) await eventStore.endEventNeverOpened(eventId);
          else hadAPlace.set(eventId, endsAt);
        }
      };
      let checking = false;
      const checkEvents = async (): Promise<void> => {
        eventAdmissions.sweep();
        if (checking) return;
        checking = true;
        const at = Math.floor(now() / 1000);
        try {
          if (eventsOn) {
            await attempt(async () => {
              for (const roomId of await eventStore.listOpenRoomsOfCancelledEvents()) {
                await attempt(() =>
                  router.endRoom(roomId, () =>
                    eventRooms.end(roomId, (close) => close(eventStore)),
                  ),
                );
              }
            });
            await attempt(() => endNeverOpened(at));
          }
          // With the switch off too: a removal is kept until its end and no longer.
          await attempt(() => eventStore.deleteEndedEventRemovals(at));
          if (eventsOn) await attempt(() => readKeptBack(eventStore));
        } finally {
          checking = false;
        }
      };
      if (eventsOn) void attempt(() => readKeptBack(eventStore));
      stopCheckingEvents = sweepOnBoundaries(
        {
          periodMs: options.eventCheckPeriodMs ?? EVENT_CHECK_PERIOD_MS,
          run: () => void checkEvents(),
        },
        options.sweepTimers,
      );
      stopCheckingRoomSessions = sweepOnBoundaries(
        {
          periodMs: options.roomSessionsPeriodMs ?? ROOM_SESSIONS_PERIOD_MS,
          run: () => void roomSessions.check(router),
        },
        options.sweepTimers,
      );
      stopSweeping = () => {
        stopRateLimitSweep();
        stopEndingRooms();
        stopSweepingJobs();
        stopErasingNoticeDetails();
        stopSendingOwedNotices();
      };
    }
    // #2609: the owner's analysis settings, read and written through Operate.
    // A write logs the model's state and code as at start, and where it is
    // set — never its name or its address.
    const keyStore = store;
    const operateAnalysis: OperateAnalysisSources = {
      environment: options.config,
      resolve: options.resolve ?? systemResolver,
      now,
      hostedKey: async (athleteId) => ownHostedKeyState(keyStore, await secretKey, athleteId),
      changed: (settings: EffectiveAnalysisSettings) => {
        logEvent(log, 'analysis-model', analysisModelLine(settings));
      },
      stopped: operateStopped.signal,
      // #2610: the tool check's connection, through the one module that names the SDK.
      localModel: (settings) =>
        createLocalModel({ settings, resolve: options.resolve ?? systemResolver }),
    };
    // #2641 (ADR 0069 D-2): the instance's own admin pages, only where the
    // operator turned them on. With no accounts, no secret or no owner they
    // say so, naming the variable.
    if (server.adminPages) {
      const accounts = identity;
      const pages = createAdmin({
        store,
        origin: server.origin,
        ownerKey: options.config.moderators.owner,
        secretKeySet: server.secretKey !== undefined,
        mainServesAdmin: mainListenerServesAdmin(options.config),
        roleOf:
          accounts === undefined ? undefined : (athleteId) => accounts.moderation.roleOf(athleteId),
        now,
        name: options.config.name,
        ...(loopbackPort === undefined ? {} : { loopbackPort }),
        addresses: server.adminAddresses,
        // #2650: the Keys page's; the card is drawn on the loopback listener only.
        instanceKeys: keys,
        // #2781: the emergency kit's, offered on the loopback listener only.
        kitSecrets: options.kitSecrets ?? [],
      });
      admin = pages;
      // Each minute: the coalesced refusals written, and the sign-in limits'
      // addresses forgotten at the end of their window (#892's promise).
      stopAdmin = sweepOnBoundaries(
        {
          periodMs: sweepPeriodMs([
            { limit: 1, windowMs: pages.rateLimitSweepPeriodMs },
            { limit: 1, windowMs: 60_000 },
          ]),
          run: () => {
            pages.sweepRateLimits();
            void pages.flushRefusals();
          },
        },
        options.sweepTimers,
      );
    }
    // #2784 (ADR 0080 D-1, D-2, D-7): the first-run setup wizard on the
    // loopback listener, with the owner's claim it mints and confirms.
    if (setupOn && identity !== undefined && loopbackPort !== undefined && server.origin !== null) {
      const wizard = createSetup({
        store,
        now,
        port: loopbackPort,
        origin: server.origin,
        remotePath: options.config.remotePath,
        // #2855: the one check of the way in this computer can make, as Status makes it.
        tunnel: tunnelReadiness({
          url: server.tunnelReadyUrl,
          resolve: options.resolve ?? systemResolver,
          fetch: globalThis.fetch,
        }),
        name: options.config.name,
        ownerKeyFromEnvironment: false,
        ownerClaim: identity.ownerClaim,
        instanceKeys: keys,
        kitSecrets: options.kitSecrets ?? [],
        offBoxSeparate: server.offBoxSeparate,
        environmentRegistration: options.config.registration,
        secretsDirectory: options.secretsDirectory,
        claimCodesVoidedAtStart: () => claimCodesVoidedAtStart,
        // #2792: the optional AI step's, read and written as Operate's are.
        analysis: {
          environment: options.config,
          resolve: operateAnalysis.resolve,
          ...(options.ollamaAddresses === undefined ? {} : { addresses: options.ollamaAddresses }),
          ...(operateAnalysis.changed === undefined ? {} : { changed: operateAnalysis.changed }),
          stopped: operateStopped.signal,
        },
      });
      setup = wizard;
      stopSetup = sweepOnBoundaries(
        {
          periodMs: sweepPeriodMs([
            { limit: 1, windowMs: wizard.rateLimitSweepPeriodMs },
            { limit: 1, windowMs: 60_000 },
          ]),
          run: () => {
            wizard.sweepRateLimits();
            void wizard.flushRefusals();
          },
        },
        options.sweepTimers,
      );
    }
    // #5124: what happened, read from the store and pushed to the owner's
    // phone. Nothing it reports calls it, so none of it can wait on a push.
    if (options.secretsDirectory !== undefined && phoneCounters !== undefined) {
      const { secretsDirectory } = options;
      const alerts = createPhoneAlerts({
        store,
        topic: () => readPhoneTopic(secretsDirectory),
        send: options.sendPush ?? pushToNtfy(),
        now,
        log,
        counters: phoneCounters,
      });
      phoneAlerts = alerts;
      // Now, so that what happens from here on is what is pushed.
      phoneAlertsReady = alerts.check();
      stopPhoneAlerts = sweepOnBoundaries(
        { periodMs: PHONE_ALERT_PERIOD_MS, run: () => void alerts.check() },
        options.sweepTimers,
      );
    }
    startWritten = writeAtStart(store, loopbackPort);
    // Replaced, not mutated (above): the accounts when there is an origin, and
    // the instance's keys whatever there is.
    handler = createHandler({
      ...handlerOptions,
      ...(admin === undefined ? {} : { admin }),
      ...(setup === undefined ? {} : { setup }),
      instanceKeys: keys,
      // #1191: sealed requests need the accounts, so they come with them.
      ...(identity === undefined
        ? {}
        : {
            identity,
            history,
            rooms,
            sealed: createSealed({ store, now, refuseClassical, versions: sealedVersions }),
            ...(sync === undefined ? {} : { sync }),
            ...(segments === undefined ? {} : { segments }),
            ...(events === undefined ? {} : { events }),
            // #2602: the owner's Operate area. Every route of it is sealed
            // only, and the handler answers `unavailable` where nothing is.
            operate: createOperate({
              store,
              status: statusSources({
                server,
                remotePath: options.config.remotePath,
                keys,
                now,
                startedAt,
                resolve: options.resolve ?? systemResolver,
                fetch: globalThis.fetch,
                disk: NODE_DISK_PROBE,
              }),
              analysis: operateAnalysis,
              ...(operateRooms === undefined ? {} : { rooms: operateRooms }),
              // #2613: the keys shown, and the routine rotation made over the
              // operator log's transaction with the same secret and origin.
              keys: {
                keys,
                over: (inside) =>
                  createInstanceKeys({
                    store: inside,
                    secret: server.secretKey,
                    origin: server.origin,
                    now: () => Math.floor(now() / 1000),
                    log,
                  }),
              },
              problems,
            }),
            ...(analysisJobs === undefined ? {} : { analysis: analysisJobs }),
            ...(hostedSettings === undefined ? {} : { hostedSettings }),
            ...(tactics === undefined ? {} : { tactics }),
            ...(sidePose === undefined ? {} : { sidePose }),
            ...(routing === undefined ? {} : { routing }),
          }),
    });
    // Whatever was synced while the model was off, or under another model, is indexed now (D-7).
    history.schedule();
    // And again every few minutes, so a model started after the instance —
    // or one that went away and came back — is picked up with no sync and no
    // restart, and an item it refused is tried again once its hour is up (#918).
    if (settings.kind === 'on') {
      const indexer = history;
      stopRetrying = sweepOnBoundaries(
        {
          periodMs: RETRY_PERIOD_MS,
          run: () => {
            indexer.schedule();
          },
        },
        options.sweepTimers,
      );
    }
    logEvent(log, 'ready', {
      identity: identity !== undefined,
      registration: options.config.registration,
      workers: server.roomWorkers,
      compression: server.compression,
      metrics: server.metrics,
    });
  };

  let opened: Promise<void>;
  if (initial === 'at-head') {
    open();
    opened = Promise.resolve();
  } else {
    // `migrating`: wait for the deploy's migrate step, answering /health meanwhile.
    logEvent(log, 'waiting', { state: 'migrating', command: MIGRATE_COMMAND });
    opened = new Promise<void>((done) => {
      const poll = async (): Promise<void> => {
        if (stopping) return;
        const state = await migrationState(path).catch((): MigrationState => 'migrating');
        // `stop()` may have run while the state was being read: opening now
        // would open a store and start a rate-limit sweep that nothing stops
        // (#892's merge review).
        if (stopping) return;
        if (state === 'at-head') {
          open();
          done();
          return;
        }
        if (state !== 'migrating') {
          // The migration finished without reaching this build's head: it failed.
          logEvent(log, 'refusing', { state, command: MIGRATE_COMMAND });
        }
        setTimeout(() => void poll(), options.migrationPollMs ?? 1_000).unref();
      };
      void poll();
    });
  }

  /**
   * What the start itself writes once the store is open (#2784): an
   * operator-log entry for each secret this start generated (ADR 0080 D-7,
   * #2781's deferred entry), and while the setup is open a new setup code in
   * its file, with a log line that says where it is and never what it is
   * (ADR 0080 D-2). A failure is logged by its name and never stops the start.
   */
  async function writeAtStart(opened: SqlStore, port: number | undefined): Promise<void> {
    try {
      for (const secret of options.kitSecrets ?? []) {
        if (!secret.generated) continue;
        await opened.recordOperatorAction(
          { actor: { source: 'start' }, action: 'secret_generated', at: Math.floor(now() / 1000) },
          () => ({
            outcome: 'done',
            detail:
              secret.variable === 'OYL_INSTANCE_SECRET_KEY'
                ? 'instance_secret_key'
                : 'metrics_token',
            value: undefined,
          }),
        );
      }
      // #2855: no code for a setup that takes none (the example address's page).
      if (setup === undefined || setupRefused || port === undefined) return;
      // #2858: the page that showed a claim code went with the process before this one, so the
      // code is voided rather than left working unseen; the claim step says why its QR went.
      claimCodesVoidedAtStart = (await opened.voidUnredeemedOwnerClaimCodes()) > 0;
      const minted = await mintSetupCode(opened, {
        mintedBy: 'start',
        now,
        directory: options.secretsDirectory,
        port,
      });
      if (minted.outcome !== 'minted') return;
      logEvent(log, SETUP_LOG_EVENT, {
        open: setupAddress(port),
        codeIn: minted.written ? `secrets/${SETUP_CODE_FILE}` : 'operator setup-code',
        validUntil: new Date(minted.expiresAt * 1000).toISOString(),
        validUntilLocal: localTimeText(minted.expiresAt),
      });
    } catch (error) {
      logUnhandled(log, null, error);
    }
  }

  return {
    url: listening.url,
    listening,
    adminLoopback,
    router,
    opened: opened.then(async () => {
      await startWritten;
      await phoneAlertsReady;
    }),
    heldRateLimitKeys: () =>
      (identity?.heldRateLimitKeys() ?? 0) +
      (rooms?.heldRateLimitKeys() ?? 0) +
      (riderLimiters?.size ?? 0),
    analysisModel: () => analysisModel,
    analysisJobs: () => analysisJobs,
    hostedSettings: () => hostedSettings,
    tactics: () => tactics,
    sidePose: () => sidePose,
    jobsRecovered: opened.then(() => jobsRecovered),
    hostedModelKey: async () =>
      store === undefined ? { kind: 'none' } : hostedKeyState(store, await secretKey),
    hostedKeyReported: opened.then(() => hostedKeyReported),
    instanceKeys: () => instanceKeys,
    voice: () => voice,
    voiceReady: opened.then(() => voiceReady),
    keysMaintained: opened.then(() => keysMaintained),
    async stop() {
      stopping = true;
      if (keysTimer !== undefined) clearTimeout(keysTimer);
      stopSweeping();
      stopRetrying();
      stopAdmin();
      stopSetup();
      stopPhoneAlerts();
      // #1796: a test question out now is ended, not left for its 30 s bound.
      hostedSettings?.stop();
      // #2709: a tactics call or warm-up out now is ended, and the hold's timer cleared.
      tactics?.stop();
      operateStopped.abort();
      await analysisJobs?.stop();
      await router.stop();
      // Not before: riders are in their rooms until the router has stopped.
      stopCheckingEvents();
      stopCheckingRoomSessions();
      await listening.close();
      await adminLoopback?.close();
      // #3781: a mail in hand gets a short, bounded time to go and its code
      // to be stored, before the store closes; never a stalled server's.
      await identity?.drainMail(options.mailDrainMs ?? MAIL_DRAIN_MS);
      await history?.idle();
      // #2641: the refusals counted since the last minute, before the store goes.
      await admin?.flushRefusals();
      await setup?.flushRefusals();
      // #2784: the start's own entries and the setup code are written before the store goes.
      await startWritten;
      // #5124: after the refusals above, so the last push knows of them.
      await phoneAlerts?.stop(options.phoneAlertDrainMs);
      await store?.close();
    },
  };
}
