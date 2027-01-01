// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * What an operator configures, read once at start-up and refused whole if any
 * of it is wrong (#767).
 *
 * This module never reads `process.env` itself: `main.ts` does, by name, so
 * `scripts/check-env-example.sh` (ENV001) sees every variable the instance
 * reads and fails when `.env.example` does not list one. A config reader that
 * took `process.env` whole would hide every name from that rule.
 *
 * ## The source offer — AGPL-3.0 §13, ADR 0036 D-6
 *
 * `GET /source` answers with the URL of the exact source of the running build.
 * Two ways to say what that is, and one of them is required:
 *
 * - **`OYL_INSTANCE_COMMIT`**, the full commit this build was made from. The URL
 *   is then this repository's tree at that commit. The Dockerfile requires it
 *   as a build argument.
 * - **`OYL_INSTANCE_SOURCE_URL`**, for an operator who MODIFIED their instance
 *   and therefore owes the offer for their own source (D-6's last bullet). It
 *   wins over the default, and it must be `https:`.
 *
 * ## Registration and moderation — #775, #83
 *
 * - **`OYL_INSTANCE_REGISTRATION`**: `open`, `approval`, `invite` or `closed`.
 *   Case does not matter. ⚠️ **Unset is `approval`** (the owner's ruling on
 *   #775, 2026-10-15): a new rider's account waits for a moderator, and only
 *   the keys the operator names register active. It was `closed` from #891's
 *   merge review until that ruling. The project's image also sets `approval`
 *   explicitly (`Dockerfile`; rulings Q5 and Q13).
 * - **`OYL_INSTANCE_OWNER_KEY`** and **`OYL_INSTANCE_DEPUTY_KEY`**: the
 *   moderators' device keys, 64 lowercase hex characters each. The deputy is
 *   optional, and the project's instance names none (#905).
 * - **`OYL_INSTANCE_PUBLIC_ROOM_MIN_ACCOUNT_DAYS`** and
 *   **`OYL_INSTANCE_PUBLIC_ROOM_MIN_RIDES`**: public-room eligibility's
 *   thresholds (`moderation/eligibility.ts`).
 * - **`OYL_INSTANCE_CLIENT_ADDRESS_HEADER`**: the header a proxy the operator
 *   runs puts the rider's address in (`cf-connecting-ip` behind a Cloudflare
 *   Tunnel). Believed only from a trusted proxy: `client-address.ts`.
 * - **`OYL_INSTANCE_TRUSTED_PROXIES`**: the proxies that header is believed
 *   from, as exact addresses separated by commas. Loopback is always trusted;
 *   unset means loopback alone (#891's review).
 *
 * ## Usernames and mail links — #3509, ADR 0105 D-2.2, D-2.3
 *
 * - **`OYL_INSTANCE_USERNAMES`**: `off`, `on` or `required`. ⚠️ **Unset is
 *   `off`**: a self-hosted instance has no usernames unless its operator
 *   turns them on (D-2.2). `on` lets a rider choose one at sign-up or later,
 *   and ask for a sign-in mail by it. `required` is the hosted instance's
 *   sign-up (D-7): a new rider must give a username, an email address, the
 *   18+ declaration and the explicit consent to health data (D-4.5).
 * - **`OYL_INSTANCE_TLS_ENDS_ON_BOX`**: `true` only where TLS ends on this
 *   machine, with no proxy or edge that terminates it in front (D-2.3's first
 *   condition). Then, and only on an `https:` origin, a mailed code also
 *   carries an `https:` link on this origin, the code in its fragment. Unset
 *   is `false`: the typed code alone, as ADR 0047 D-8 has it.
 *
 * ⚠️ **Neither set is a refusal to start, not a default.** An instance that does
 * not know which source it is would have to offer the repository's `main`,
 * which is not the source of what is running — the one answer §13 does not
 * accept. Failing at start-up is the only place that is cheap.
 */

import {
  readAllowanceSettings,
  readSharedModelRequest,
  readShareSettings,
  type AllowanceSettings,
  type RawAllowanceSettings,
  type RawSharedModelRequest,
  type RawShareSettings,
  type SharedModelRequest,
} from './analysis/allowance-settings.ts';
import { readRiderLimits, type RawRiderLimits, type RiderLimits } from './rider-limits.ts';
import { isReasoningTokens, MAXIMUM_REASONING_TOKENS } from './analysis/model-turn.ts';
import { isAddress, normalisedAddress } from './client-address.ts';
import { configuredHostProblem, isAddressLiteral } from './history/address.ts';
import {
  DEFAULT_DOCUMENT_PREFIX,
  DEFAULT_EMBEDDING_MODEL,
  DEFAULT_QUERY_PREFIX,
  type EmbeddingSettings,
} from './history/embedder.ts';
import {
  DEFAULT_PUBLIC_ROOM_THRESHOLDS,
  type PublicRoomThresholds,
} from './moderation/eligibility.ts';
import type { Moderators } from './moderation/moderation.ts';
import { BUILT_DOCUMENTS } from './documents/built.ts';
import { readLegalSettings, type LegalSettings, type RawLegalSettings } from './legal.ts';
import { readTermsSettings, type RawTermsSettings, type TermsSettings } from './terms.ts';
import {
  readSecurityTxtSettings,
  type RawSecurityTxtSettings,
  type SecurityTxtSettings,
} from './security-txt.ts';

/** This repository. The same URL `apps/web/src/privacy/policy.ts` §`REPOSITORY` names. */
export const REPOSITORY = 'https://github.com/openzigs/onyourleft';

/** Where the instance listens when nothing is set. */
export const DEFAULT_HOST = '127.0.0.1';
export const DEFAULT_PORT = 8787;

/** The largest request body the instance reads, in bytes, before answering `payload_too_large`. */
export const DEFAULT_BODY_LIMIT_BYTES = 1024 * 1024;

/** How an instance takes new riders (#775). */
export type RegistrationMode = 'open' | 'approval' | 'invite' | 'closed';

export const REGISTRATION_MODES: readonly RegistrationMode[] = [
  'open',
  'approval',
  'invite',
  'closed',
];

/**
 * The mode an instance registers in when the operator sets none: a new account
 * waits for a moderator (the owner's ruling on #775, 2026-10-15; `closed`
 * before it).
 */
export const DEFAULT_REGISTRATION: RegistrationMode = 'approval';

/** Whether, and how, an instance takes usernames (#3509, ADR 0105 D-2.2). */
export type UsernameMode = 'off' | 'on' | 'required';

export const USERNAME_MODES: readonly UsernameMode[] = ['off', 'on', 'required'];

/** Unset: no usernames, as a self-hosted instance has by default (D-2.2). */
export const DEFAULT_USERNAMES: UsernameMode = 'off';

/** The longest name an operator may give their instance, in characters. */
export const MAXIMUM_INSTANCE_NAME_LENGTH = 64;

/** The raw values, as the environment gives them. */
export interface RawConfig
  extends
    RawLegalSettings,
    RawTermsSettings,
    RawSecurityTxtSettings,
    RawAllowanceSettings,
    RawShareSettings,
    RawSharedModelRequest,
    RawRiderLimits {
  readonly host?: string | undefined;
  readonly port?: string | undefined;
  readonly commit?: string | undefined;
  readonly sourceUrl?: string | undefined;
  readonly registration?: string | undefined;
  readonly usernames?: string | undefined;
  readonly tlsEndsOnBox?: string | undefined;
  /** `OYL_INSTANCE_PROJECT_DOCUMENTS`: `on` serves the project's own documents (#4006). */
  readonly projectDocuments?: string | undefined;
  /**
   * `OYL_INSTANCE_CONSUMER_HEALTH_DATA_PAGE`: `on` serves the Consumer Health
   * Data page too, once the owner has approved its text (#3515).
   */
  readonly consumerHealthDataPage?: string | undefined;
  readonly ownerKey?: string | undefined;
  readonly deputyKey?: string | undefined;
  readonly publicRoomMinAccountDays?: string | undefined;
  readonly publicRoomMinRides?: string | undefined;
  readonly clientAddressHeader?: string | undefined;
  readonly trustedProxies?: string | undefined;
  readonly remotePath?: string | undefined;
  readonly embeddingUrl?: string | undefined;
  readonly embeddingModel?: string | undefined;
  readonly embeddingDocumentPrefix?: string | undefined;
  readonly embeddingQueryPrefix?: string | undefined;
  readonly analysisModelUrl?: string | undefined;
  readonly analysisModel?: string | undefined;
  readonly analysisModelReasoningTokens?: string | undefined;
  readonly analysisModelContextTokens?: string | undefined;
  readonly pictureModel?: string | undefined;
  readonly routingUrl?: string | undefined;
  readonly name?: string | undefined;
}

/**
 * The history index (#835, ADR 0040): on, with the embedding model's settings,
 * or off and why. ⚠️ **Off is never a refusal to start** (D-6): the rest of the
 * instance does not depend on it, so a missing or refused address turns the
 * index off and the instance says so in its log.
 */
export type HistorySettings =
  | { readonly kind: 'on'; readonly embedding: EmbeddingSettings }
  | {
      readonly kind: 'off';
      /** Which refusal, short enough for the log to carry (`log.ts`). */
      readonly code: HistoryOffCode;
      /** The sentence an operator reads. */
      readonly reason: string;
    };

/** Why the history index is off. */
export type HistoryOffCode =
  'not-set' | 'not-a-url' | 'not-origin' | 'not-local' | 'tls-by-name' | 'bad-model' | 'bad-prefix';

/**
 * The analysis model (#1096, ADR 0046 D-9 source 1): an OpenAI-compatible
 * server at a LOCAL address, and the model the operator pulled — or off, and
 * why. Like the history index, off is never a refusal to start.
 */
export type AnalysisModelSettings =
  | {
      readonly kind: 'on';
      /** The OpenAI-compatible base URL: `http://ollama:11434/v1`. */
      readonly baseUrl: URL;
      /** The model the operator pulled. There is no default (ADR 0031 D-4). */
      readonly model: string;
      /**
       * What a turn may spend reasoning, when the operator says this model
       * reasons (`OYL_INSTANCE_ANALYSIS_MODEL_REASONING_TOKENS`, #1268).
       * Absent: the agent finds out from the model's replies.
       */
      readonly reasoningTokens?: number;
      /**
       * The context the operator says the model server loads the model with
       * (`OYL_INSTANCE_ANALYSIS_MODEL_CONTEXT_TOKENS`, #2840). Absent: not
       * known, and the agent does not check a turn against it.
       */
      readonly contextTokens?: number;
    }
  | {
      readonly kind: 'off';
      readonly code: AnalysisModelOffCode;
      readonly reason: string;
    };

/** Why the analysis model is off. */
export type AnalysisModelOffCode =
  | 'not-set'
  | 'not-a-url'
  | 'not-base-url'
  | 'not-local'
  | 'tls-by-name'
  | 'no-model'
  | 'bad-model'
  | 'bad-reasoning'
  | 'bad-context';

/**
 * The model the side camera's pictures are shown to (#1106): the local server
 * the analysis model is on, and a model the operator named FOR PICTURES — or
 * off, and why. Off is never a refusal to start, and it is the default: an
 * instance takes no picture until its operator names a model that reads them.
 */
export type PictureModelSettings =
  | {
      readonly kind: 'on';
      /** `OYL_INSTANCE_ANALYSIS_MODEL_URL`'s base URL: one local server, both models. */
      readonly baseUrl: URL;
      /** The model the operator pulled for pictures. There is no default (ADR 0031 D-4). */
      readonly model: string;
    }
  | {
      readonly kind: 'off';
      readonly code: PictureModelOffCode;
      readonly reason: string;
    };

/** Why no local model takes pictures. `no-server` carries the server's own refusal. */
export type PictureModelOffCode = 'not-set' | 'no-server' | 'bad-model';

/**
 * The routing engine the route planner snaps to roads with (#2008, ADR 0010
 * D-4): Valhalla at a LOCAL address — or off, and why. Like every optional
 * service here, off is never a refusal to start: a rider's planner draws
 * straight lines, as it does with no instance at all (ADR 0036 D-3).
 */
export type RoutingSettings =
  | {
      readonly kind: 'on';
      /** Valhalla's origin: `http://routing:8002`. */
      readonly endpoint: URL;
    }
  | {
      readonly kind: 'off';
      readonly code: RoutingOffCode;
      readonly reason: string;
    };

/** Why there is no routing engine. */
export type RoutingOffCode = 'not-set' | 'not-a-url' | 'not-origin' | 'not-local' | 'tls-by-name';

/** The `.env` lines the analysis model is read from (#2609). */
export type AnalysisModelEnv = Pick<
  RawConfig,
  | 'analysisModelUrl'
  | 'analysisModel'
  | 'analysisModelReasoningTokens'
  | 'analysisModelContextTokens'
>;

/** A configuration the instance can start with. */
export interface Config {
  /**
   * ⚠️ Whether *Join* on an upcoming group ride is served (#5130), beside the
   * events' own switch. **No setting turns it on**: `readConfig` never gives
   * it, so only a test has it, until the limits of ADR 0128 D-1.8 are built
   * (#5131).
   */
  readonly eventJoins?: true;
  readonly host: string;
  readonly port: number;
  /** The full commit of this build, when known. */
  readonly commit: string | null;
  /** The URL `GET /source` answers with. */
  readonly sourceUrl: string;
  readonly bodyLimitBytes: number;
  readonly registration: RegistrationMode;
  /** Whether riders have usernames here, and must (#3509). */
  readonly usernames: UsernameMode;
  /**
   * The operator declared that TLS ends on this machine (#3509, ADR 0105
   * D-2.3): a mailed code may also carry a link. Read with the origin, which
   * must be `https:` too (`identity.ts` §`mailLinkBase`).
   */
  readonly tlsEndsOnBox: boolean;
  /** The moderators' device keys (#83, #775). */
  readonly moderators: Moderators;
  readonly publicRooms: PublicRoomThresholds;
  /** The header a local proxy puts the client's address in, lower case, or `null`. */
  readonly clientAddressHeader: string | null;
  /**
   * The proxies the header is believed from besides loopback, each as
   * `client-address.ts` §`normalisedAddress` writes it. Empty: loopback only.
   */
  readonly trustedProxies: readonly string[];
  /**
   * How riders reach this instance from outside the machine (#2805, ADR 0079),
   * as `OYL_INSTANCE_REMOTE_PATH` names it, or `null` when the operator named
   * none. `funnel` is the one that changes what is served: the public listener
   * answers every `/admin` path `not_found` (ADR 0079 D-3).
   */
  readonly remotePath: RemotePath | null;
  /** The history index's embedding model, or why there is none (#835). */
  readonly history: HistorySettings;
  /** The analysis agent's model, or why there is none (#1096). */
  readonly analysis: AnalysisModelSettings;
  /**
   * The three `.env` lines {@link analysis} was read from, as they were
   * written (#2609): what a field the operator's settings row leaves unset
   * falls back to, one field at a time (`analysis/settings.ts`).
   */
  readonly analysisEnv: AnalysisModelEnv;
  /** The local model for the side camera's pictures, or why there is none (#1106). */
  readonly pictures: PictureModelSettings;
  /** The routing engine the route planner snaps to roads with, or why there is none (#2008). */
  readonly routing: RoutingSettings;
  /**
   * What the operator calls this instance, which a rider's app shows once it
   * is connected (#777) — or `null`, and the app then names the instance by
   * its address. Never invented here: a default name would be a name no
   * operator chose.
   */
  readonly name: string | null;
  /**
   * What the legal and contact page names, and whether public rooms are on
   * (#908, `legal.ts`): on with no contact or no accountable person is a
   * refusal to start.
   */
  readonly legal: LegalSettings;
  /**
   * The terms of service this instance publishes, and the date they took
   * effect (#909, `terms.ts`), or `null` for none: never a default.
   */
  readonly terms: TermsSettings | null;
  /**
   * Whether this is the project's own hosted instance, which serves the
   * project's documents (#4006, `documents/documents.ts`): the privacy
   * policy, the Consumer Health Data page and the page for deleting an
   * account, and the hosted terms at `/terms` when no terms file is named.
   * Absent or `false` on every other instance.
   */
  readonly projectDocuments?: boolean;
  /**
   * Whether the project's instance also serves the Consumer Health Data page
   * (#3515, `documents/documents.ts` §`servedDocuments`): off until its
   * operator turns it on, which waits on the owner's approval of the text,
   * so a deploy never publishes a draft. Absent or `false` everywhere else.
   */
  readonly consumerHealthDataPage?: boolean;
  /**
   * What `/.well-known/security.txt` says (#3733, `security-txt.ts`), or
   * `null` for no file and a `404`: never a default. An `Expires` more than a
   * year ahead is a refusal to start; one that has passed starts, and the
   * route answers `404` from it on (#3882).
   */
  readonly securityTxt: SecurityTxtSettings | null;
  /**
   * The hosted instance's AI allowance (#3513, `analysis/allowance-settings.ts`):
   * absent on an instance whose operator set no `OYL_INSTANCE_AI_SPEND_CEILING`,
   * which meters nothing.
   */
  readonly allowance?: AllowanceSettings;
  /**
   * The operator's key is offered to other riders (#3512, ADR 0105 D-6.1):
   * only on an instance declared the hosted one, and only under the
   * allowance. Absent: a hosted job runs on the rider's own key alone.
   */
  readonly shareModelKey?: true;
  /**
   * Extra fields of every request on that shared key (#4002,
   * `analysis/allowance-settings.ts` §`readSharedModelRequest`): only with it
   * offered. Absent: none.
   */
  readonly sharedModelRequest?: SharedModelRequest;
  /**
   * What one rider may keep and make (#4318, `rider-limits.ts`): absent on an
   * instance whose operator set none of them, which limits nothing.
   */
  readonly riderLimits?: RiderLimits;
}

/**
 * The remote paths ADR 0079 names: the owner's tailnet through `tailscale
 * serve` (D-2), the same with Funnel on (D-3), or a Cloudflare named tunnel
 * for an owner with a domain (D-4).
 */
export type RemotePath = 'tailnet' | 'funnel' | 'cloudflare';

/**
 * The header each path's proxy puts the rider's address in (#2805). `tailscale
 * serve` REPLACES `X-Forwarded-For` with the address the connection came from
 * — measured on 2026-11-18: a copy the client sent did not survive — and
 * Cloudflare writes `CF-Connecting-IP`. Behind Cloudflare `X-Forwarded-For` is
 * appended to, not replaced, so a client could choose its start: each path has
 * exactly one header, and the other is refused.
 */
export const REMOTE_PATH_ADDRESS_HEADER: Readonly<Record<RemotePath, string>> = {
  tailnet: 'x-forwarded-for',
  funnel: 'x-forwarded-for',
  cloudflare: 'cf-connecting-ip',
};

export type ConfigResult =
  | { readonly ok: true; readonly config: Config }
  | { readonly ok: false; readonly problems: readonly string[] };

const COMMIT = /^[0-9a-f]{40}$/;
const DEVICE_KEY = /^[0-9a-f]{64}$/;
const HEADER = /^[a-z0-9-]{1,64}$/;

/** A character a rider's screen should never be handed in a name. */
const UNSHOWABLE = /[\p{Cc}\p{Cf}\u2028\u2029]/u;

const present = (value: string | undefined): value is string =>
  value !== undefined && value.trim() !== '';

/** Read and check a configuration. Every problem is reported, not only the first. */
export function readConfig(raw: RawConfig, now: Date = new Date()): ConfigResult {
  const problems: string[] = [];

  const host = present(raw.host) ? raw.host.trim() : DEFAULT_HOST;

  let port = DEFAULT_PORT;
  if (present(raw.port)) {
    const value = /^[0-9]+$/.test(raw.port.trim()) ? Number(raw.port.trim()) : Number.NaN;
    if (!Number.isInteger(value) || value < 0 || value > 65535) {
      problems.push('OYL_INSTANCE_PORT must be a whole number from 0 to 65535.');
    } else {
      port = value;
    }
  }

  let commit: string | null = null;
  if (present(raw.commit)) {
    const value = raw.commit.trim();
    if (COMMIT.test(value)) {
      commit = value;
    } else {
      problems.push('OYL_INSTANCE_COMMIT must be a full 40-character lower-case commit id.');
    }
  }

  let sourceUrl: string | undefined;
  if (present(raw.sourceUrl)) {
    let parsed: URL | undefined;
    try {
      parsed = new URL(raw.sourceUrl.trim());
    } catch {
      parsed = undefined;
    }
    if (parsed?.protocol === 'https:') {
      sourceUrl = parsed.href;
    } else {
      problems.push('OYL_INSTANCE_SOURCE_URL must be an https: URL.');
    }
  } else if (commit !== null) {
    sourceUrl = `${REPOSITORY}/tree/${commit}`;
  } else if (!present(raw.commit)) {
    problems.push(
      'Set OYL_INSTANCE_COMMIT to the commit this build was made from, or ' +
        'OYL_INSTANCE_SOURCE_URL to where its source is: AGPL-3.0 §13 requires the ' +
        'instance to offer the source of what is running (ADR 0036 D-6).',
    );
  }

  let usernames = DEFAULT_USERNAMES;
  if (present(raw.usernames)) {
    const value = raw.usernames.trim().toLowerCase();
    if ((USERNAME_MODES as readonly string[]).includes(value)) {
      usernames = value as UsernameMode;
    } else {
      problems.push('OYL_INSTANCE_USERNAMES must be one of off, on or required.');
    }
  }
  let tlsEndsOnBox = false;
  if (present(raw.tlsEndsOnBox)) {
    const value = raw.tlsEndsOnBox.trim().toLowerCase();
    if (value === 'true' || value === 'false') {
      tlsEndsOnBox = value === 'true';
    } else {
      problems.push('OYL_INSTANCE_TLS_ENDS_ON_BOX must be true or false.');
    }
  }

  let registration = DEFAULT_REGISTRATION;
  if (present(raw.registration)) {
    const value = raw.registration.trim().toLowerCase();
    if ((REGISTRATION_MODES as readonly string[]).includes(value)) {
      registration = value as RegistrationMode;
    } else {
      problems.push('OYL_INSTANCE_REGISTRATION must be one of open, approval, invite or closed.');
    }
  }

  const moderators: { owner?: string; deputy?: string } = {};
  for (const [role, name, value] of [
    ['owner', 'OYL_INSTANCE_OWNER_KEY', raw.ownerKey],
    ['deputy', 'OYL_INSTANCE_DEPUTY_KEY', raw.deputyKey],
  ] as const) {
    if (!present(value)) continue;
    if (DEVICE_KEY.test(value.trim())) {
      moderators[role] = value.trim();
    } else {
      problems.push(`${name} must be a device key: 64 lower-case hex characters.`);
    }
  }
  if (moderators.owner !== undefined && moderators.owner === moderators.deputy) {
    problems.push('OYL_INSTANCE_OWNER_KEY and OYL_INSTANCE_DEPUTY_KEY must be two different keys.');
  }

  const whole = (value: string | undefined, name: string, fallback: number): number => {
    if (!present(value)) return fallback;
    const trimmed = value.trim();
    if (/^[0-9]{1,6}$/.test(trimmed)) return Number(trimmed);
    problems.push(`${name} must be a whole number from 0 to 999999.`);
    return fallback;
  };
  const publicRooms: PublicRoomThresholds = {
    minimumAccountDays: whole(
      raw.publicRoomMinAccountDays,
      'OYL_INSTANCE_PUBLIC_ROOM_MIN_ACCOUNT_DAYS',
      DEFAULT_PUBLIC_ROOM_THRESHOLDS.minimumAccountDays,
    ),
    minimumCompletedRides: whole(
      raw.publicRoomMinRides,
      'OYL_INSTANCE_PUBLIC_ROOM_MIN_RIDES',
      DEFAULT_PUBLIC_ROOM_THRESHOLDS.minimumCompletedRides,
    ),
  };

  let clientAddressHeader: string | null = null;
  if (present(raw.clientAddressHeader)) {
    const value = raw.clientAddressHeader.trim().toLowerCase();
    if (HEADER.test(value)) {
      clientAddressHeader = value;
    } else {
      problems.push('OYL_INSTANCE_CLIENT_ADDRESS_HEADER must be a header name.');
    }
  }

  const trustedProxies: string[] = [];
  if (present(raw.trustedProxies)) {
    for (const entry of raw.trustedProxies.split(',').map((each) => each.trim())) {
      if (isAddress(entry)) {
        trustedProxies.push(normalisedAddress(entry));
      } else {
        problems.push(
          'OYL_INSTANCE_TRUSTED_PROXIES must be IP addresses separated by commas, each written exactly as the connection reports it.',
        );
        break;
      }
    }
  }

  let remotePath: RemotePath | null = null;
  if (present(raw.remotePath)) {
    const value = raw.remotePath.trim().toLowerCase();
    if (value === 'tailnet' || value === 'funnel' || value === 'cloudflare') {
      remotePath = value;
      const wanted = REMOTE_PATH_ADDRESS_HEADER[value];
      if (clientAddressHeader !== wanted) {
        problems.push(
          `OYL_INSTANCE_REMOTE_PATH=${value} needs OYL_INSTANCE_CLIENT_ADDRESS_HEADER=${wanted}: that is the header its proxy writes the rider's address in.`,
        );
      }
    } else {
      problems.push('OYL_INSTANCE_REMOTE_PATH must be one of tailnet, funnel or cloudflare.');
    }
  }

  let instanceName: string | null = null;
  if (present(raw.name)) {
    const value = raw.name.trim();
    // Shown to riders, so no control, bidirectional or invisible character —
    // the rule a display name has (`@onyourleft/domain` §`checkDisplayName`),
    // applied to the one other name the app renders from an instance.
    if ([...value].length > MAXIMUM_INSTANCE_NAME_LENGTH || UNSHOWABLE.test(value)) {
      problems.push(
        `OYL_INSTANCE_NAME must be at most ${String(MAXIMUM_INSTANCE_NAME_LENGTH)} characters, with no control, bidirectional or invisible character.`,
      );
    } else {
      instanceName = value;
    }
  }

  let projectDocuments = false;
  if (present(raw.projectDocuments)) {
    const value = raw.projectDocuments.trim().toLowerCase();
    if (value === 'on' || value === 'off') {
      projectDocuments = value === 'on';
    } else {
      problems.push('OYL_INSTANCE_PROJECT_DOCUMENTS must be on or off.');
    }
  }
  // #3515: the Consumer Health Data page waits on the owner's approval of its
  // text, so it is off unless the operator says otherwise, and only the
  // project's instance, which serves the documents, can say it.
  let consumerHealthDataPage = false;
  if (present(raw.consumerHealthDataPage)) {
    const value = raw.consumerHealthDataPage.trim().toLowerCase();
    if (value !== 'on' && value !== 'off') {
      problems.push('OYL_INSTANCE_CONSUMER_HEALTH_DATA_PAGE must be on or off.');
    } else if (value === 'on' && !projectDocuments) {
      problems.push(
        'OYL_INSTANCE_CONSUMER_HEALTH_DATA_PAGE=on needs OYL_INSTANCE_PROJECT_DOCUMENTS=on.',
      );
    } else {
      consumerHealthDataPage = value === 'on';
    }
  }

  const legal = readLegalSettings(raw, problems);
  // #4006: the project's instance publishes the hosted terms it carries, from
  // the date its operator gives them, unless a terms file is named. No date,
  // no terms: the date is how riders are told of a change (`terms.ts`).
  const builtInTerms =
    projectDocuments &&
    !present(raw.termsText) &&
    raw.termsFileUnreadable !== true &&
    present(raw.termsVersion);
  const terms = readTermsSettings(
    builtInTerms ? { ...raw, termsText: BUILT_DOCUMENTS.hostedTerms } : raw,
    problems,
  );
  const securityTxt = readSecurityTxtSettings(raw, problems, now);
  // #3513: the hosted instance's AI allowance; unset, nothing is metered.
  const allowance = readAllowanceSettings(raw, problems);
  // #3512: Share mode, honoured only on the declared hosted instance.
  const share = readShareSettings(raw, allowance, problems);
  // #4002: extra request fields, for that shared key only.
  const sharedModelRequest = readSharedModelRequest(raw, share.shareModelKey, problems);
  // #4318: a rider's storage, rides a month and rooms a day; unset, no limit.
  const riderLimits = readRiderLimits(raw, problems);

  if (problems.length > 0 || sourceUrl === undefined) {
    return { ok: false, problems };
  }
  const history = readHistorySettings(raw);
  const analysis = readAnalysisModelSettings(raw);
  const pictures = readPictureModelSettings(raw);
  const routing = readRoutingSettings(raw);
  return {
    ok: true,
    config: {
      host,
      port,
      commit,
      sourceUrl,
      bodyLimitBytes: DEFAULT_BODY_LIMIT_BYTES,
      registration,
      usernames,
      tlsEndsOnBox,
      moderators,
      publicRooms,
      clientAddressHeader,
      trustedProxies,
      remotePath,
      history,
      analysis,
      analysisEnv: {
        analysisModelUrl: raw.analysisModelUrl,
        analysisModel: raw.analysisModel,
        analysisModelReasoningTokens: raw.analysisModelReasoningTokens,
        analysisModelContextTokens: raw.analysisModelContextTokens,
      },
      pictures,
      routing,
      name: instanceName,
      legal,
      terms,
      projectDocuments,
      consumerHealthDataPage,
      securityTxt,
      ...(allowance === undefined ? {} : { allowance }),
      ...(share.shareModelKey ? { shareModelKey: true as const } : {}),
      ...(sharedModelRequest === undefined ? {} : { sharedModelRequest }),
      ...(riderLimits === undefined ? {} : { riderLimits }),
    },
  };
}

/** A model name as Ollama spells one: `name`, `name:tag`, `namespace/name:tag`. */
const MODEL_NAME = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,199}$/;

// eslint-disable-next-line no-control-regex -- matching control characters is the point
const CONTROL = /[\u0000-\u001F\u007F-\u009F]/;

/**
 * The history index's settings (#835, ADR 0040 D-5, D-6), read from
 * `OYL_INSTANCE_EMBEDDING_URL`, `…_MODEL`, `…_DOCUMENT_PREFIX` and
 * `…_QUERY_PREFIX`.
 *
 * - **No address, no index.** Nothing is defaulted: the instance does not
 *   assume a model server is running anywhere.
 * - **The address is local or refused** (D-6): its host must be loopback, a
 *   private address or a single-label name (`address.ts`
 *   §`configuredHostProblem`), it must be `http:` or `https:`, and it names the
 *   server's origin only — no path, no query, no credentials. Every connection
 *   checks where the name resolved to as well (`embedder.ts`).
 * - **`https:` only at an address literal** (#1248, as #1187 for the analysis
 *   model). Every request goes to the address the name was checked at, never
 *   to the name (`embedder.ts` §`embedUrl`), so a certificate issued to a NAME
 *   cannot verify: TLS would fail on every request and report only
 *   `unreachable`. A name with `https:` is refused here instead, saying why
 *   (`tls-by-name`).
 * - **The model defaults to `nomic-embed-text`** (the owner's ruling, D-5), and
 *   its prefixes to that model's own. For any other model the prefixes default
 *   to none, because another model's convention is its own. A prefix that is
 *   set is used exactly as it is set, spaces included; set to nothing (as a
 *   copied `.env.example` leaves it) it is unset.
 */
export function readHistorySettings(raw: RawConfig): HistorySettings {
  const off = (code: HistoryOffCode, reason: string): HistorySettings => ({
    kind: 'off',
    code,
    reason,
  });
  if (!present(raw.embeddingUrl)) {
    return off(
      'not-set',
      'OYL_INSTANCE_EMBEDDING_URL is not set, so no embedding model is configured.',
    );
  }
  let url: URL;
  try {
    url = new URL(raw.embeddingUrl.trim());
  } catch {
    return off('not-a-url', 'OYL_INSTANCE_EMBEDDING_URL is not a URL.');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return off('not-a-url', 'OYL_INSTANCE_EMBEDDING_URL must be an http: or https: URL.');
  }
  if (url.username !== '' || url.password !== '' || url.search !== '' || url.hash !== '') {
    return off(
      'not-origin',
      'OYL_INSTANCE_EMBEDDING_URL must be the model server’s address alone.',
    );
  }
  if (url.pathname !== '/' && url.pathname !== '') {
    return off(
      'not-origin',
      'OYL_INSTANCE_EMBEDDING_URL must be the model server’s address, with no path.',
    );
  }
  const hostProblem = configuredHostProblem(url.hostname);
  if (hostProblem !== undefined) {
    return off(
      'not-local',
      `OYL_INSTANCE_EMBEDDING_URL was refused because ${hostProblem}: the embedding model must be on this machine or its private network (ADR 0040 D-6).`,
    );
  }
  if (url.protocol === 'https:' && !isAddressLiteral(url.hostname)) {
    return off(
      'tls-by-name',
      'OYL_INSTANCE_EMBEDDING_URL was refused because it is https: by a name: each request goes to the address the name was checked at, so a certificate issued to the name cannot verify. Use http: on the private network, or https: at the address itself.',
    );
  }
  const model = present(raw.embeddingModel) ? raw.embeddingModel.trim() : DEFAULT_EMBEDDING_MODEL;
  if (!MODEL_NAME.test(model)) {
    return off(
      'bad-model',
      'OYL_INSTANCE_EMBEDDING_MODEL must be a model name, such as name or name:tag.',
    );
  }
  const isDefault = model === DEFAULT_EMBEDDING_MODEL;
  const documentPrefix = present(raw.embeddingDocumentPrefix)
    ? raw.embeddingDocumentPrefix
    : isDefault
      ? DEFAULT_DOCUMENT_PREFIX
      : '';
  const queryPrefix = present(raw.embeddingQueryPrefix)
    ? raw.embeddingQueryPrefix
    : isDefault
      ? DEFAULT_QUERY_PREFIX
      : '';
  for (const [name, prefix] of [
    ['OYL_INSTANCE_EMBEDDING_DOCUMENT_PREFIX', documentPrefix],
    ['OYL_INSTANCE_EMBEDDING_QUERY_PREFIX', queryPrefix],
  ] as const) {
    if (prefix.length > 100 || CONTROL.test(prefix)) {
      return off(
        'bad-prefix',
        `${name} must be at most 100 characters, with no control character.`,
      );
    }
  }
  return {
    kind: 'on',
    embedding: { endpoint: new URL(url.origin), model, documentPrefix, queryPrefix },
  };
}

/**
 * The analysis model's settings (#1096, ADR 0046 D-9 source 1), read from
 * `OYL_INSTANCE_ANALYSIS_MODEL_URL` and `OYL_INSTANCE_ANALYSIS_MODEL`.
 *
 * - **No address, no analysis.** Nothing is defaulted.
 * - **The address is local or refused**, by the history index's own rule
 *   (`history/address.ts` §`configuredHostProblem`, ADR 0040 D-6): loopback,
 *   a private, link-local, shared or unique-local literal, or a single-label
 *   (Compose) name. A public name and `.local` are refused here; where a name
 *   resolves to is checked again on every request (`analysis/model.ts`).
 * - **It is a base URL**: `http:` or `https:`, no credentials, query or
 *   fragment. A path is kept (`/v1`), because an OpenAI-compatible server is
 *   addressed by one.
 * - **`https:` only at an address literal** (#1187). Every turn sends to the
 *   address the name was checked at, never to the name (`analysis/model.ts`
 *   §`atAddress`), so a certificate issued to a NAME cannot verify: TLS would
 *   fail on every turn and report only `model-unreachable`. A name with
 *   `https:` is refused here instead, saying why (`tls-by-name`).
 * - **The model has NO default**, and no model is named in source or the
 *   documentation (ADR 0031 D-4): an address with no model is off, saying so.
 */
export function readAnalysisModelSettings(raw: RawConfig): AnalysisModelSettings {
  const off = (code: AnalysisModelOffCode, reason: string): AnalysisModelSettings => ({
    kind: 'off',
    code,
    reason,
  });
  const server = localModelServer(raw);
  if (!('baseUrl' in server)) return server;
  const { baseUrl } = server;
  if (!present(raw.analysisModel)) {
    return off(
      'no-model',
      'OYL_INSTANCE_ANALYSIS_MODEL is not set: name the model you pulled. There is no default.',
    );
  }
  const model = raw.analysisModel.trim();
  if (!MODEL_NAME.test(model)) {
    return off(
      'bad-model',
      'OYL_INSTANCE_ANALYSIS_MODEL must be a model name, such as name or name:tag.',
    );
  }
  let contextTokens: number | undefined;
  if (present(raw.analysisModelContextTokens)) {
    contextTokens = Number(raw.analysisModelContextTokens.trim());
    if (!isContextTokens(contextTokens)) {
      return off(
        'bad-context',
        `OYL_INSTANCE_ANALYSIS_MODEL_CONTEXT_TOKENS must be a whole number from ${String(MINIMUM_CONTEXT_TOKENS)} to ${String(MAXIMUM_CONTEXT_TOKENS)}, or not set.`,
      );
    }
  }
  const context = contextTokens === undefined ? {} : { contextTokens };
  if (!present(raw.analysisModelReasoningTokens)) return { kind: 'on', baseUrl, model, ...context };
  const reasoningTokens = Number(raw.analysisModelReasoningTokens.trim());
  if (!isReasoningTokens(reasoningTokens)) {
    return off(
      'bad-reasoning',
      `OYL_INSTANCE_ANALYSIS_MODEL_REASONING_TOKENS must be a whole number from 1 to ${MAXIMUM_REASONING_TOKENS}, or not set.`,
    );
  }
  return { kind: 'on', baseUrl, model, reasoningTokens, ...context };
}

/**
 * The least context an operator may state: 2 048 tokens. Version 2's system
 * prompt and five tools are about 1 400 tokens before any ride (#2840's
 * measurement), so less cannot hold a turn at all.
 */
export const MINIMUM_CONTEXT_TOKENS = 2_048;

/** The most: 1 048 576 tokens, past any model this instance would run. */
export const MAXIMUM_CONTEXT_TOKENS = 1_048_576;

/** Whether `value` is a whole number of tokens an operator may state as the context. */
export function isContextTokens(value: number): boolean {
  return (
    Number.isInteger(value) && value >= MINIMUM_CONTEXT_TOKENS && value <= MAXIMUM_CONTEXT_TOKENS
  );
}

/**
 * Why a local model address the operator's settings name is refused, or
 * `undefined` (#2609): {@link readAnalysisModelSettings}'s own rules for
 * `OYL_INSTANCE_ANALYSIS_MODEL_URL`, so the app's path refuses exactly what
 * `.env` does, with the same code.
 */
export function analysisModelUrlProblem(url: string): AnalysisModelOffCode | undefined {
  const server = localModelServer({ analysisModelUrl: url });
  return 'baseUrl' in server ? undefined : server.code;
}

/** `bad-model` for a name {@link readAnalysisModelSettings} would refuse, or `undefined` (#2609). */
export function analysisModelNameProblem(model: string): 'bad-model' | undefined {
  return MODEL_NAME.test(model.trim()) ? undefined : 'bad-model';
}

/**
 * The side camera's picture model (#1106), read from
 * `OYL_INSTANCE_PICTURE_MODEL` and the server at
 * `OYL_INSTANCE_ANALYSIS_MODEL_URL`, by {@link readAnalysisModelSettings}'s
 * rules for that address. ⚠️ **Not set is off**: the analysis model is not
 * used for pictures, because a model that writes may not read a picture and
 * some servers answer about a picture they dropped. The operator names the
 * one that does.
 */
export function readPictureModelSettings(raw: RawConfig): PictureModelSettings {
  if (!present(raw.pictureModel)) {
    return {
      kind: 'off',
      code: 'not-set',
      reason: 'OYL_INSTANCE_PICTURE_MODEL is not set, so no local model takes pictures.',
    };
  }
  const server = localModelServer(raw);
  if (!('baseUrl' in server)) {
    return {
      kind: 'off',
      code: 'no-server',
      reason: `OYL_INSTANCE_PICTURE_MODEL is set, and the server it is on is not usable. ${server.reason}`,
    };
  }
  const model = raw.pictureModel.trim();
  if (!MODEL_NAME.test(model)) {
    return {
      kind: 'off',
      code: 'bad-model',
      reason: 'OYL_INSTANCE_PICTURE_MODEL must be a model name, such as name or name:tag.',
    };
  }
  return { kind: 'on', baseUrl: server.baseUrl, model };
}

/**
 * The local model server's base URL, or why `OYL_INSTANCE_ANALYSIS_MODEL_URL`
 * gives none. Exported for the Operate area's read of what the server offers
 * and its tool check (#2610), which need the server before a model is named.
 */
export function localModelServer(
  raw: RawConfig,
): { readonly baseUrl: URL } | Extract<AnalysisModelSettings, { readonly kind: 'off' }> {
  const off = (code: AnalysisModelOffCode, reason: string) =>
    ({ kind: 'off', code, reason }) as const;
  if (!present(raw.analysisModelUrl)) {
    return off(
      'not-set',
      'OYL_INSTANCE_ANALYSIS_MODEL_URL is not set, so no analysis model is configured.',
    );
  }
  let url: URL;
  try {
    url = new URL(raw.analysisModelUrl.trim());
  } catch {
    return off('not-a-url', 'OYL_INSTANCE_ANALYSIS_MODEL_URL is not a URL.');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return off('not-a-url', 'OYL_INSTANCE_ANALYSIS_MODEL_URL must be an http: or https: URL.');
  }
  if (url.username !== '' || url.password !== '' || url.search !== '' || url.hash !== '') {
    return off(
      'not-base-url',
      'OYL_INSTANCE_ANALYSIS_MODEL_URL must be the server’s base URL alone, with no credentials, query or fragment.',
    );
  }
  const hostProblem = configuredHostProblem(url.hostname);
  if (hostProblem !== undefined) {
    return off(
      'not-local',
      `OYL_INSTANCE_ANALYSIS_MODEL_URL was refused because ${hostProblem}: the analysis model must be on this machine or its private network (ADR 0046 D-9, ADR 0040 D-6).`,
    );
  }
  if (url.protocol === 'https:' && !isAddressLiteral(url.hostname)) {
    return off(
      'tls-by-name',
      'OYL_INSTANCE_ANALYSIS_MODEL_URL was refused because it is https: by a name: each request goes to the address the name was checked at, so a certificate issued to the name cannot verify. Use http: on the private network, or https: at the address itself.',
    );
  }
  return { baseUrl: new URL(url.href.replace(/\/+$/, '')) };
}

/**
 * What `createIdentity` takes from the configuration (#775): the registration
 * mode, the moderators and the public-room thresholds. One function, so the
 * entry point that opens the store (#780) and the test that starts an
 * instance with nothing configured hand the identity the same settings.
 */
export function identitySettings(config: Config): {
  readonly registration: RegistrationMode;
  readonly usernames: UsernameMode;
  readonly tlsEndsOnBox: boolean;
  readonly moderators: Moderators;
  readonly publicRooms: PublicRoomThresholds;
} {
  return {
    registration: config.registration,
    usernames: config.usernames,
    tlsEndsOnBox: config.tlsEndsOnBox,
    moderators: config.moderators,
    publicRooms: config.publicRooms,
  };
}

/**
 * The routing engine's settings (#2008), read from `OYL_INSTANCE_ROUTING_URL`.
 * The same rules as the history index's model address
 * ({@link readHistorySettings}), and for the same reason: Valhalla's API has
 * no authentication and answers anything about any place, so it is reached on
 * this machine or its private network, by its origin alone, and every request
 * checks where the name resolved to (`routing/valhalla.ts`).
 */
export function readRoutingSettings(raw: RawConfig): RoutingSettings {
  const off = (code: RoutingOffCode, reason: string): RoutingSettings => ({
    kind: 'off',
    code,
    reason,
  });
  if (!present(raw.routingUrl)) {
    return off(
      'not-set',
      'OYL_INSTANCE_ROUTING_URL is not set, so no routing engine is configured.',
    );
  }
  let url: URL;
  try {
    url = new URL(raw.routingUrl.trim());
  } catch {
    return off('not-a-url', 'OYL_INSTANCE_ROUTING_URL is not a URL.');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return off('not-a-url', 'OYL_INSTANCE_ROUTING_URL must be an http: or https: URL.');
  }
  if (
    url.username !== '' ||
    url.password !== '' ||
    url.search !== '' ||
    url.hash !== '' ||
    (url.pathname !== '/' && url.pathname !== '')
  ) {
    return off(
      'not-origin',
      'OYL_INSTANCE_ROUTING_URL must be the routing engine’s address alone, with no path.',
    );
  }
  const hostProblem = configuredHostProblem(url.hostname);
  if (hostProblem !== undefined) {
    return off(
      'not-local',
      `OYL_INSTANCE_ROUTING_URL was refused because ${hostProblem}: the routing engine must be on this machine or its private network.`,
    );
  }
  if (url.protocol === 'https:' && !isAddressLiteral(url.hostname)) {
    return off(
      'tls-by-name',
      'OYL_INSTANCE_ROUTING_URL was refused because it is https: by a name: each request goes to the address the name was checked at, so a certificate issued to the name cannot verify. Use http: on the private network.',
    );
  }
  return { kind: 'on', endpoint: url };
}
