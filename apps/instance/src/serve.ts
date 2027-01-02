// SPDX-License-Identifier: AGPL-3.0-or-later

import { readFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { join } from 'node:path';

import manifest from '../package.json' with { type: 'json' };
import { readConfig } from './config.ts';
import { InstanceRefusal, startInstance } from './instance.ts';
import { logEvent, type LogSink } from './log.ts';
import { SMTP_PASSWORD_FILE, type SmtpPasswordFile } from './mail/smtp-settings.ts';
import { readDiscordTokenFile, readServerConfig } from './server-config.ts';
import { resolveSecrets } from './setup/secrets.ts';

/**
 * What `main.ts` starts, once the resolve hook is registered (#767, #780).
 *
 * Every variable is read HERE, by name, and nowhere else — see `config.ts` and
 * `server-config.ts` for why, and `.env.example` for what each one means.
 */

const log: LogSink = (line) => {
  process.stdout.write(`${line}\n`);
};

// #909: the operator's terms, read once. A file named and not readable is a
// refusal to start (`terms.ts`), never a page that says there are none.
const termsFile = process.env.OYL_INSTANCE_TERMS_FILE;
let termsText: string | undefined;
let termsFileUnreadable = false;
if (termsFile !== undefined && termsFile.trim() !== '') {
  try {
    termsText = readFileSync(termsFile.trim(), 'utf8');
  } catch {
    termsFileUnreadable = true;
  }
}

const http = readConfig({
  host: process.env.OYL_INSTANCE_HOST,
  port: process.env.OYL_INSTANCE_PORT,
  commit: process.env.OYL_INSTANCE_COMMIT,
  sourceUrl: process.env.OYL_INSTANCE_SOURCE_URL,
  registration: process.env.OYL_INSTANCE_REGISTRATION,
  usernames: process.env.OYL_INSTANCE_USERNAMES,
  tlsEndsOnBox: process.env.OYL_INSTANCE_TLS_ENDS_ON_BOX,
  ownerKey: process.env.OYL_INSTANCE_OWNER_KEY,
  deputyKey: process.env.OYL_INSTANCE_DEPUTY_KEY,
  publicRoomMinAccountDays: process.env.OYL_INSTANCE_PUBLIC_ROOM_MIN_ACCOUNT_DAYS,
  publicRoomMinRides: process.env.OYL_INSTANCE_PUBLIC_ROOM_MIN_RIDES,
  clientAddressHeader: process.env.OYL_INSTANCE_CLIENT_ADDRESS_HEADER,
  trustedProxies: process.env.OYL_INSTANCE_TRUSTED_PROXIES,
  remotePath: process.env.OYL_INSTANCE_REMOTE_PATH,
  embeddingUrl: process.env.OYL_INSTANCE_EMBEDDING_URL,
  embeddingModel: process.env.OYL_INSTANCE_EMBEDDING_MODEL,
  embeddingDocumentPrefix: process.env.OYL_INSTANCE_EMBEDDING_DOCUMENT_PREFIX,
  embeddingQueryPrefix: process.env.OYL_INSTANCE_EMBEDDING_QUERY_PREFIX,
  analysisModelUrl: process.env.OYL_INSTANCE_ANALYSIS_MODEL_URL,
  analysisModel: process.env.OYL_INSTANCE_ANALYSIS_MODEL,
  analysisModelReasoningTokens: process.env.OYL_INSTANCE_ANALYSIS_MODEL_REASONING_TOKENS,
  analysisModelContextTokens: process.env.OYL_INSTANCE_ANALYSIS_MODEL_CONTEXT_TOKENS,
  pictureModel: process.env.OYL_INSTANCE_PICTURE_MODEL,
  routingUrl: process.env.OYL_INSTANCE_ROUTING_URL,
  name: process.env.OYL_INSTANCE_NAME,
  contactEmail: process.env.OYL_INSTANCE_CONTACT_EMAIL,
  contactLanguages: process.env.OYL_INSTANCE_CONTACT_LANGUAGES,
  accountablePerson: process.env.OYL_INSTANCE_ACCOUNTABLE_PERSON,
  legalRepresentative: process.env.OYL_INSTANCE_LEGAL_REPRESENTATIVE,
  privacyPolicyUrl: process.env.OYL_INSTANCE_PRIVACY_POLICY_URL,
  publicRooms: process.env.OYL_INSTANCE_PUBLIC_ROOMS,
  termsText,
  termsVersion: process.env.OYL_INSTANCE_TERMS_VERSION,
  termsFileUnreadable,
  // #4006: the project's hosted instance serves the project's documents.
  projectDocuments: process.env.OYL_INSTANCE_PROJECT_DOCUMENTS,
  // #3515: and its Consumer Health Data page, once the owner approved the text.
  consumerHealthDataPage: process.env.OYL_INSTANCE_CONSUMER_HEALTH_DATA_PAGE,
  // #3733: security.txt, its Canonical on the origin `readServerConfig` owns.
  securityContact: process.env.OYL_INSTANCE_SECURITY_CONTACT,
  securityExpires: process.env.OYL_INSTANCE_SECURITY_EXPIRES,
  // #3513: the hosted instance's AI allowance. Unset on a self-hosted instance.
  aiSpendCeiling: process.env.OYL_INSTANCE_AI_SPEND_CEILING,
  hostingBill: process.env.OYL_INSTANCE_HOSTING_BILL,
  aiInputPrice: process.env.OYL_INSTANCE_AI_INPUT_PRICE,
  aiOutputPrice: process.env.OYL_INSTANCE_AI_OUTPUT_PRICE,
  aiFreeWriteUps: process.env.OYL_INSTANCE_AI_FREE_WRITE_UPS,
  aiWriteUpsPerMonth: process.env.OYL_INSTANCE_AI_WRITE_UPS_PER_MONTH,
  aiReplansPerMonth: process.env.OYL_INSTANCE_AI_REPLANS_PER_MONTH,
  aiRideMinutesPerMonth: process.env.OYL_INSTANCE_AI_RIDE_MINUTES_PER_MONTH,
  // #3512: the hosted instance, and the operator's key offered to other riders.
  hosted: process.env.OYL_INSTANCE_HOSTED,
  shareModelKey: process.env.OYL_INSTANCE_SHARED_MODEL,
  // #4002: extra fields of every request on that key.
  sharedModelRequest: process.env.OYL_INSTANCE_SHARED_MODEL_REQUEST,
  // #4318: what one rider may keep and make. Unset on a self-hosted instance.
  storagePerRiderMb: process.env.OYL_INSTANCE_STORAGE_PER_RIDER_MB,
  ridesPerMonth: process.env.OYL_INSTANCE_RIDES_PER_MONTH,
  roomsPerDay: process.env.OYL_INSTANCE_ROOMS_PER_DAY,
  origin: process.env.OYL_INSTANCE_ORIGIN,
});
// #2781 (ADR 0080 D-4): the secrets from the environment, else from their
// files in the secrets folder, made there on the first start. Refused whole
// before anything else starts, naming a file and never what it holds.
const secrets = await resolveSecrets(
  {
    directory: process.env.OYL_INSTANCE_SECRETS_DIR,
    secretKey: process.env.OYL_INSTANCE_SECRET_KEY,
    metricsToken: process.env.OYL_INSTANCE_METRICS_TOKEN,
    metrics: process.env.OYL_INSTANCE_METRICS,
    database: process.env.OYL_INSTANCE_DATABASE,
    blobs: process.env.OYL_INSTANCE_BLOBS,
  },
  { log },
);
if (!secrets.ok) {
  for (const problem of secrets.problems) process.stderr.write(`instance: ${problem}\n`);
  process.exit(1);
}

// #3734: the SMTP password, from its file in the secrets folder and never the
// environment, read only when a mailer is configured. A read that throws is
// `unreadable`, and what it said is dropped.
const secretsDirectory = process.env.OYL_INSTANCE_SECRETS_DIR?.trim();
let smtpPasswordFile: SmtpPasswordFile = { kind: 'unset' };
if (process.env.OYL_INSTANCE_SMTP_HOST?.trim() && secretsDirectory) {
  try {
    smtpPasswordFile = {
      kind: 'read',
      text: readFileSync(join(secretsDirectory, SMTP_PASSWORD_FILE), 'utf8'),
    };
  } catch {
    smtpPasswordFile = { kind: 'unreadable' };
  }
}

const server = readServerConfig(
  {
    database: process.env.OYL_INSTANCE_DATABASE,
    blobs: process.env.OYL_INSTANCE_BLOBS,
    origin: process.env.OYL_INSTANCE_ORIGIN,
    roomWorkers: process.env.OYL_INSTANCE_ROOM_WORKERS,
    maxRoomSockets: process.env.OYL_INSTANCE_MAX_ROOM_SOCKETS,
    maxRoomsRunning: process.env.OYL_INSTANCE_MAX_ROOMS_RUNNING,
    maxRidersSeated: process.env.OYL_INSTANCE_MAX_RIDERS_SEATED,
    compression: process.env.OYL_INSTANCE_WS_COMPRESSION,
    metrics: process.env.OYL_INSTANCE_METRICS,
    pingIntervalMs: process.env.OYL_INSTANCE_PING_INTERVAL_MS,
    metricsToken: secrets.metricsToken,
    secretKey: secrets.secretKey,
    analysisHeartbeatMs: process.env.OYL_INSTANCE_ANALYSIS_HEARTBEAT_MS,
    // #2146: from a file, read once here, and never from the environment.
    discordBotTokenFile: readDiscordTokenFile(
      process.env.OYL_INSTANCE_DISCORD_BOT_TOKEN_FILE,
      (path) => readFileSync(path, 'utf8'),
    ),
    discordGuildId: process.env.OYL_INSTANCE_DISCORD_GUILD_ID,
    tunnelReadyUrl: process.env.OYL_INSTANCE_TUNNEL_READY_URL,
    adminPages: process.env.OYL_INSTANCE_ADMIN_PAGES,
    adminRiderPages: process.env.OYL_INSTANCE_ADMIN_RIDER_PAGES,
    signInRecords: process.env.OYL_INSTANCE_SIGN_IN_RECORDS,
    countryFile: process.env.OYL_INSTANCE_COUNTRY_FILE,
    sealedRefuseV1: process.env.OYL_INSTANCE_REFUSE_CLASSICAL_SEALING,
    refuseHostedReplans: process.env.OYL_INSTANCE_REFUSE_HOSTED_REPLANS,
    offBoxSeparate: process.env.OYL_INSTANCE_OFFBOX_SEPARATE,
    adminLoopbackPort: process.env.OYL_INSTANCE_ADMIN_LOOPBACK_PORT,
    adminLoopbackPeers: process.env.OYL_INSTANCE_ADMIN_LOOPBACK_PEERS,
    adminAddresses: process.env.OYL_INSTANCE_ADMIN_ADDRESSES,
    mail: {
      host: process.env.OYL_INSTANCE_SMTP_HOST,
      port: process.env.OYL_INSTANCE_SMTP_PORT,
      tls: process.env.OYL_INSTANCE_SMTP_TLS,
      user: process.env.OYL_INSTANCE_SMTP_USER,
      from: process.env.OYL_INSTANCE_SMTP_FROM,
      dailyBudget: process.env.OYL_INSTANCE_MAIL_DAILY_BUDGET,
      secretsDirectory,
      passwordFile: smtpPasswordFile,
    },
  },
  availableParallelism(),
);

const problems = [...(http.ok ? [] : http.problems), ...(server.ok ? [] : server.problems)];
if (!http.ok || !server.ok) {
  for (const problem of problems) process.stderr.write(`instance: ${problem}\n`);
  process.exit(1);
}

// The history index is never a reason not to start (ADR 0040 D-6), so a
// refused embedding address is said here, whole, and the instance goes on.
if (http.config.history.kind === 'off' && http.config.history.code !== 'not-set') {
  process.stderr.write(`instance: the history index is off: ${http.config.history.reason}\n`);
}

// Nor is the analysis model (#1096, ADR 0046 D-9): a refused address, or an
// address with no model named, is said here and analysis stays off.
if (http.config.analysis.kind === 'off' && http.config.analysis.code !== 'not-set') {
  process.stderr.write(`instance: analysis is off: ${http.config.analysis.reason}\n`);
}

// Nor is the picture model (#1106): named and unusable is said here, and no
// local model takes pictures.
if (http.config.pictures.kind === 'off' && http.config.pictures.code !== 'not-set') {
  process.stderr.write(`instance: pictures are off: ${http.config.pictures.reason}\n`);
}

// Nor is the routing engine (#2008): a refused address is said here, and
// riders' planners draw straight lines.
if (http.config.routing.kind === 'off' && http.config.routing.code !== 'not-set') {
  process.stderr.write(`instance: routing is off: ${http.config.routing.reason}\n`);
}

// #3513: metered, with no price to reserve a job's worst case at — every job
// on the operator's key is refused `hosted_unavailable` until both are set.
if (http.config.allowance !== undefined && http.config.allowance.price === undefined) {
  process.stderr.write(
    'instance: hosted AI is metered and OYL_INSTANCE_AI_INPUT_PRICE and OYL_INSTANCE_AI_OUTPUT_PRICE are not set: every job on the operator’s key is refused until they are.\n',
  );
}

const notices = readFileSync(new URL('../third-party.txt', import.meta.url), 'utf8');

let instance;
try {
  instance = await startInstance({
    config: http.config,
    server: server.config,
    version: manifest.version,
    notices,
    log,
    // #2781: what the loopback Keys page's emergency kit holds.
    kitSecrets: secrets.fromFiles,
    // #2784 (ADR 0080 D-2): where the first-run setup code's file goes.
    ...(process.env.OYL_INSTANCE_SECRETS_DIR?.trim()
      ? { secretsDirectory: process.env.OYL_INSTANCE_SECRETS_DIR.trim() }
      : {}),
  });
} catch (error) {
  if (error instanceof InstanceRefusal) {
    process.stderr.write(`instance: ${error.message}\n`);
    process.exit(1);
  }
  throw error;
}
const running = instance;

logEvent(log, 'listening', {
  url: running.url,
  version: manifest.version,
  commit: http.config.commit,
});

// Docker stops a container with SIGTERM and waits before it kills it — 20 s in
// `deploy/home/compose.yaml` (`stop_grace_period`), 10 s by Docker's default:
// rooms are told the server is stopping, results already final are written,
// and the store is closed well inside either.
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => {
    logEvent(log, 'stopping', { signal });
    void running.stop().then(
      () => process.exit(0),
      () => process.exit(1),
    );
  });
}
