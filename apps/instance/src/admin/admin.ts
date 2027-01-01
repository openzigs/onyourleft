// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **The instance's own admin pages: the sign-in, the session and the
 * owner's passkeys** (#2641, #2642, ADR 0069 D-1, D-2, D-4, D-8), and since
 * #2645 the pages: the shell, Status and the operator log (`pages.ts`),
 * answered from the admin route table (`admin-routes.ts`). The loopback
 * listener is #2643's.
 *
 * Mounted only when the operator sets `OYL_INSTANCE_ADMIN_PAGES=on`
 * (`instance.ts`); otherwise `/admin` is `not_found`, as any path with no
 * route is. Never on the Durable Object adapter, which has no operator CLI to
 * mint a code (ADR 0069 D-2). `handler.ts` sends every `/admin` path here
 * before its route table, and an `/admin` response carries
 * `headers.ts` §`ADMIN_HEADERS` and never the handler's CORS `*`.
 *
 * ## Who may sign in
 *
 * Only **the athlete holding `OYL_INSTANCE_OWNER_KEY`**, and there is no
 * name to type: a good one-time code, or an assertion by one of the owner's
 * passkeys, opens a session for that athlete. The deputy has no admin sign-in
 * at all (ADR 0046 D-9 Q9). Every request asks again: a session whose stored
 * owner key is not the current `OYL_INSTANCE_OWNER_KEY`, or whose athlete no
 * longer holds it (`moderation.roleOf`), is ENDED — its row deleted — and the
 * browser is sent to sign in. With no `OYL_INSTANCE_ORIGIN` (no accounts), no
 * `OYL_INSTANCE_SECRET_KEY` (as every Operate route), no
 * `OYL_INSTANCE_OWNER_KEY`, or no account holding it, the pages say they are
 * unavailable and why, naming the variable and never its value.
 *
 * ## The session
 *
 * A cookie, `__Host-oyl-admin`, `Secure; HttpOnly; SameSite=Strict; Path=/`
 * with no `Max-Age`, carrying 32 random bytes; the store keeps only its
 * SHA-256 (`admin_session`). **15 minutes idle and 2 hours absolute,
 * enforced here from the row**, never by the cookie. A new token at every
 * sign-in, and a cookie already held is never adopted.
 *
 * ## Passkeys (#2642, ADR 0069 D-1, and the owner's answers to Q-A and Q-C)
 *
 * - **A code session can enrol ONE passkey and read the pages that name no
 *   rider**, and nothing else, on either listener (Q-A: no; ADR 0130 D-2.5).
 *   Enrolling ends it, and the owner signs in with the new passkey, which
 *   proves it works.
 * - **The RP ID is the host of `OYL_INSTANCE_ORIGIN`** and the origin is
 *   checked exactly; a passkey whose stored RP ID is another host stays
 *   listed, marked not usable here, until it is revoked. `userVerification:
 *   'required'`, `attestation: 'none'`, Ed25519 and ES256 only, at most ten.
 *   The verifier is `webauthn.ts`, by hand against WebCrypto (D-6).
 * - **A passkey is bound to the `OYL_INSTANCE_OWNER_KEY` it was enrolled
 *   under**: once the operator names another key, it signs nobody in until
 *   it is revoked, as a session of the old key ends (the epic's owner-only
 *   constraint, read for passkeys).
 * - **A passkey enrolled on either listener reads only the pages that name no
 *   rider, and changes nothing, until `operator admin-passkeys confirm <id>`
 *   is run on the host** (Q-C, limit 2; ADR 0130 D-2.6): an edge that
 *   substituted its own credential at enrolment cannot confirm it. Read from
 *   the passkey's own record on every request.
 * - **A page that names a rider needs that passkey to have answered in THIS
 *   session in the last 15 minutes** (#5122, ADR 0130 D-6): at the sign-in, or
 *   at a read check, whose challenge has a purpose of its own and is never
 *   taken for a change's.
 * - **Every change needs a fresh step-up** (D-4, `step-up.ts`): an assertion
 *   by a CONFIRMED passkey, in the same `POST`, over a challenge the instance
 *   issued for this session, for that action and the SHA-256 of its fields,
 *   single use, two minutes. Revoking a passkey is the one change this issue
 *   adds; it ends every session that passkey opened.
 *
 * ## Two listeners (#2643, ADR 0069 D-4, D-5)
 *
 * The main one, through the tunnel: origin `OYL_INSTANCE_ORIGIN`, cookie
 * `__Host-oyl-admin`, RP ID its host, log source `admin_tunnel`. And, when
 * `OYL_INSTANCE_ADMIN_LOOPBACK_PORT` is set, the loopback one: origin
 * `http://<name>.localhost:<port>`, the instance's own name (`host.ts`, #5122,
 * ADR 0130 D-2.9), cookie {@link LOOPBACK_COOKIE}, RP ID that name, source
 * `admin_loopback`. Which one a request came in on is
 * `ClientInfo.listener`, written by the adapter that owns the listener and
 * never by a header or a peer address; a session or a passkey of one is
 * nothing on the other. ⚠️ The loopback listener grants NOTHING the tunnel
 * does not — a passkey enrolled there needs the host's confirm too — because
 * on Docker Desktop the tunnel container can reach it
 * (docs/operating-an-instance.md, "Admin pages on the server machine").
 * The optional `OYL_INSTANCE_ADMIN_ADDRESSES` refuses a TUNNEL sign-in from
 * any address it does not list, before the code is looked at.
 *
 * ## CSRF: three layers (ADR 0069 D-4)
 *
 * `SameSite=Strict`; a synchronizer token in every form of a session, refused
 * when absent or another session's; and every `POST` refused unless its
 * `Origin` is exactly `OYL_INSTANCE_ORIGIN` and its `Sec-Fetch-Site`, when
 * sent, is `same-origin` (the loopback listener's own origin there). A
 * signed-in `GET` is refused unless its `Sec-Fetch-Site` is `same-origin` or
 * `none` (#5122, ADR 0130 D-2.8), before anything is read, logged or counted. The token is the SHA-256 of `oyl-admin-csrf:` and
 * the session's token — 256 bits nobody without the cookie can compute — so
 * the page can render it while the store keeps only ITS SHA-256 too. A
 * refused `POST` changes nothing. A `GET` changes nothing but the session's
 * own last-seen time.
 *
 * ⚠️ **`Host` is checked on every request** (DNS rebinding): it must be the
 * host of `OYL_INSTANCE_ORIGIN` — the instance's own name and the port on
 * the loopback listener — and any other, `localhost` included, is told which
 * address to open, with no form and no session read.
 *
 * ## The order of the checks (#5122, ADR 0130 D-2)
 *
 * The listener (`handler.ts`), `Host`, the settings, the session unless the
 * route is one of {@link WITHOUT_SESSION}, the path and the method, where the
 * request came from, a confirmed passkey, its last answer, the limit. The
 * first that fails answers, in one place, and nothing after it runs. Only
 * what passes them all restarts the idle clock.
 *
 * ## Rate limits and the log
 *
 * Sign-in attempts — a code redeemed, a passkey sign-in begun or finished:
 * at most 10 a minute per client address and 30 a minute in all (ADR 0069
 * D-4); step-up challenges at most 30 a minute per session. Every sign-in is
 * an `admin_sign_in` entry, every enrolment an `admin_passkey_enrolled` and
 * every revocation an `admin_passkey_revoked`, each in the same transaction
 * as its change. Refusals are counted in memory, by kind, and
 * {@link Admin.flushRefusals} writes at most one `admin_refused` entry per
 * kind with the count: `instance.ts` runs it every minute and as the
 * instance stops, so a flood cannot grow the append-only log without bound,
 * and a crash loses at most a minute's counts.
 *
 * ## The pages read the routes, never the store (#2645, ADR 0069 D-2)
 *
 * Status is `GET /v1/operate/status` and the log `GET /v1/operate/log`, each
 * called through {@link AdminSeam} as the owner: what a page shows is the
 * route's answer. Accounts (#2646) is `GET /v1/operate/status` and, by ADR
 * 0069 D-9, the moderation routes' queue, approved or refused through the
 * two moderation routes D-9 admits. The log's one query, `cursor`, is the route's own cursor
 * handed back: it is held to the shape the route writes
 * ({@link LOG_CURSOR}) before it is put into the path the seam is called
 * with, and the route checks it again. No other part of the browser's request
 * reaches the seam. The Passkeys page is the one page drawn from the store:
 * the passkeys are the admin layer's own (#2642), no route's.
 *
 * Nothing here renders a token, a code, a key or a coordinate.
 */

import { randomHex, randomToken, sha256Hex } from '../auth/crypto.ts';
import type { Caller } from '../auth/identity.ts';
import { addressKey, clientKey, createRateLimiters, type RateLimit } from '../auth/rate-limit.ts';
import {
  analysisHolds,
  type OperateAnalysisAnswer,
  type OperateAnalysisChange,
  type OperateJobsAnswer,
  type OperateLocalModelsAnswer,
  type OperateStatusAnswer,
  type OperateToolCheckOutcome,
} from '@onyourleft/operate-text';

import { escapeHtml } from '../html.ts';
import { ATHLETE_ID, MAXIMUM_REASON_LENGTH, type ModeratorRole } from '../moderation/moderation.ts';
import type { InstanceKeys } from '../keys/instance-keys.ts';
import { keysView } from '../operate/operate.ts';
import type { ClientInfo } from '../route-kit.ts';
import type {
  AdminPasskeyRecord,
  AdminSessionRecord,
  AdminSource,
  FoundAdminSession,
  OperatorChange,
  SqlStore,
} from '../store/sql-store.ts';
import type { AuditPage } from '../store/audit.ts';
import { type RiderList, type RiderRecord, type ShownAddress } from '../store/one-rider.ts';
import type { RidersPage, RidersQuery } from '../store/rider-admin.ts';
import type { RiderToDecide } from '../store/rider-changes.ts';
import { emergencyKitText, EMERGENCY_KIT_FILE_NAME } from '../setup/emergency-kit.ts';
import type { SecretFromFile } from '../setup/secrets.ts';
import { ADMIN_LANDING, ADMIN_ROUTES, isServed, type AdminRoute } from './admin-routes.ts';
import { adminCodeSha256 } from './code.ts';
import { adminResponse, inlineStylePolicy } from './headers.ts';
import { adminAddress, adminHostLabel, adminHostName } from './host.ts';
import {
  accountsBody,
  accountsPath,
  waitingPages,
  WAITING_SHOWN,
  analysisBody,
  backupsBody,
  keysBody,
  problemsBody,
  roomsBody,
  isSaveProblem,
  logBody,
  NEEDS_PASSKEY_HEADING,
  needsPasskeyBody,
  NOT_OPENED_HERE,
  NOT_SIGNED_IN,
  NOTHING_HERE,
  passkeysBody,
  plainPage,
  type PlainPage,
  READ_CHECK_HEADING,
  readCheckBody,
  TYPE_IT_AGAIN_TEXT,
  readCheckRefusedBody,
  outcomeHtml,
  shellPage,
  signInPage,
  mainAddressLine,
  WRONG_ADDRESS,
  statusBody,
  type AccountsNotice,
  type BackupRecordAnswer,
  type BackupsNotice,
  type BackupsView,
  type KeysNotice,
  type ProblemAnswer,
  type ProblemsView,
  type RoomAnswer,
  type AnalysisNotice,
  type AnalysisOffer,
  type LogEntryAnswer,
  type LogView,
  type PasskeyView,
  type RegistrationAnswer,
  type RegistrationDecision,
  type ShellView,
  type SignInNotice,
} from './pages.ts';
import { PASSKEY_SCRIPT } from './passkey-script.ts';
import {
  EMAIL_LIMIT_TEXT,
  EMAIL_MANY_TEXT,
  RIDER_CLOSED_HEADING,
  RIDER_HEADING,
  riderBody,
  riderClosedBody,
  type RiderView,
} from './rider-page.ts';
import {
  changeText,
  decideBody,
  decisionText,
  isChangeReason,
  LIFT_HEADING,
  reportNamed,
  START_AGAIN_FIRST_TEXT,
  statementOf,
  type RiderAfter,
  SUSPEND_HEADING,
  suspensionProblem,
} from './rider-changes.ts';
import { riderPath, type Closing } from './rider-closing.ts';
import { ridersBody, type RidersView } from './rider-pages.ts';
import { auditBody, AUDIT_HEADING, type AuditView } from './audit-page.ts';
import { auditAsked, auditPath, auditQueryOf, type AuditAsked } from './audit-query.ts';
import { signInsAsked, signInsBody, type SignInsShown, type SignInsView } from './sign-ins-page.ts';
import {
  AfterEntryError,
  AUDIT_DATA_ROUTE,
  createRiderData,
  SIGN_INS_DATA_ROUTE,
  isRiderSort,
  isRiderState,
  RIDER_DATA_ROUTE,
  RIDER_DECIDE_DATA_ROUTE,
  RIDER_EMAIL_DATA_ROUTE,
  RIDER_REVOKE_DATA_ROUTE,
  RIDER_SESSIONS_DATA_ROUTE,
  RIDERS_DATA_ROUTE,
  type ConsentsInForce,
  type RiderCall,
  type RiderData,
  type RiderDataOptions,
} from './rider-routes.ts';
import {
  ADMIN_FORM_LIMIT_BYTES,
  ADMIN_CHALLENGE_SECONDS,
  ADMIN_CHANGES,
  bindingOf,
  boundFields,
  isAdminChange,
  type AdminChange,
} from './step-up.ts';
import { ADMIN_SHEET, ADMIN_STYLE } from './style.ts';
import {
  challengeOf,
  COSE_ALGORITHMS,
  fromBase64Url,
  MAX_CREDENTIAL_ID_BYTES,
  verifyAssertion,
  verifyRegistration,
  WebAuthnRefused,
  type AssertionResponse,
} from './webauthn.ts';

/** The session cookie's name on the tunnel listener (ADR 0069 D-4). */
export const ADMIN_COOKIE = '__Host-oyl-admin';

/**
 * The session cookie's name on the loopback listener (#2643, ADR 0069 D-4):
 * no `__Host-` prefix and no `Secure`, because WebKit 26.6 keeps neither on
 * `http://localhost` — measured with `tools/admin-cookie-probe.ts`; Chromium
 * 153, Chrome 157 and Firefox 155 keep both. The server checks the token,
 * never the name.
 */
export const LOOPBACK_COOKIE = 'oyl-admin-loopback';

/** Which listener a request came in on: the main one (through the tunnel), or the loopback one. */
export type AdminListener = 'tunnel' | 'loopback';

/** One listener's admin pages. */
type AdminSeamHandler = (
  request: Request,
  body: Uint8Array | null | 'too-large',
  client: ClientInfo,
  seam: AdminSeam,
) => Promise<Response>;

/** A session not used for this long is over, in seconds. */
export const ADMIN_IDLE_SECONDS = 15 * 60;

/** A session is over this long after it was opened, however it was used, in seconds. */
export const ADMIN_LIFETIME_SECONDS = 2 * 60 * 60;

export { ADMIN_FORM_LIMIT_BYTES };

/** The most passkeys the owner may hold (ADR 0069 D-1). */
export const MAX_ADMIN_PASSKEYS = 10;

/** The longest name the owner may give a passkey, in characters. */
export const PASSKEY_LABEL_LIMIT = 60;

/** For how long a passkey's answer opens the pages that name a rider, in seconds (ADR 0130 D-6). */
export const READ_CHECK_SECONDS = 15 * 60;

export interface AdminLimits {
  /** Sign-in attempts per client address. */
  readonly perAddress: RateLimit;
  /** Sign-in attempts from everybody together. */
  readonly overall: RateLimit;
  /** Step-up challenges per session (#2642); 30 a minute unless a test sets its own. */
  readonly stepUpPerSession?: RateLimit;
  /** Pages that name a rider, per session (#5122, ADR 0130 D-2); 60 a minute unless a test sets its own. */
  readonly readsPerSession?: RateLimit;
  /** Searches for a rider, per session, each counted as a page too (#5119); 20 a minute unless a test sets its own. */
  readonly searchesPerSession?: RateLimit;
}

export const DEFAULT_ADMIN_LIMITS: Required<AdminLimits> = {
  perAddress: { limit: 10, windowMs: 60_000 },
  overall: { limit: 30, windowMs: 60_000 },
  stepUpPerSession: { limit: 30, windowMs: 60_000 },
  readsPerSession: { limit: 60, windowMs: 60_000 },
  searchesPerSession: { limit: 20, windowMs: 60_000 },
};

/**
 * What a refusal is counted as, in its `admin_refused` entry. ⚠️ A sign-in's
 * and a signed-in session's are never the same kind (#5124): the owner's
 * phone is told of them apart (`sql-store.ts` §`alertActivity`), and only a
 * session that is signed in can cause the second four.
 */
export type AdminRefusal =
  // A sign-in: from outside the listed addresses, its code or passkey, or too many of them.
  | 'address'
  | 'code'
  | 'passkey'
  | 'counter'
  | 'rate_limited'
  // A signed-in session: a passkey it was not let add, and a change it was not let make.
  | 'enrol'
  | 'step_up'
  | 'step_up_counter'
  | 'step_up_rate_limited'
  // And a passkey check for reading that did not pass (#5122).
  | 'read_check'
  | 'read_check_counter'
  // Or a page that names a rider, asked for with no such check, or by no confirmed passkey.
  | 'read_locked'
  // A form with no token of the session's, or from another site.
  | 'csrf'
  | 'origin';

/**
 * The seam ADR 0069 D-2 decides: a route of the table called IN-PROCESS, as
 * the owner, through every check the route declares — never a method, path
 * or query from the browser. `handler.ts` builds it; a `GET` reaches only a
 * route marked `admin: 'read'`, a `POST` or `DELETE` only one marked
 * `'change'` (#2648), and any other is `not_found` there before it is called.
 */
export interface AdminSeam {
  /**
   * `path` may carry a query the admin layer built and checked; the handler
   * matches its pathname. `body` is the JSON a change sends, built here from
   * a form this layer checked — never the browser's own.
   */
  dispatch(
    method: 'GET' | 'POST' | 'DELETE',
    path: string,
    owner: Caller,
    client: ClientInfo,
    body?: Readonly<Record<string, unknown>>,
  ): Promise<Response>;
  /**
   * A route of the riders' own table (#5119, `rider-routes.ts`), on the admin
   * listener only and only with the pages about riders switched on;
   * `not_found` for anybody and anywhere else.
   */
  riders(method: string, path: string, client: ClientInfo, call: RiderCall): Promise<Response>;
  /** Writes the problem line of an error that a page answers for itself (#5119): its name, and no more. */
  failed(error: unknown): void;
}

export interface AdminOptions {
  readonly store: SqlStore;
  /** `OYL_INSTANCE_ORIGIN`, or `null`: no accounts, so no owner. */
  readonly origin: string | null;
  /**
   * `OYL_INSTANCE_OWNER_KEY`, or `undefined` — and then the key the owner's
   * claim recorded, read from the store on every request (ADR 0080 D-3).
   */
  readonly ownerKey: string | undefined;
  /** Whether `OYL_INSTANCE_SECRET_KEY` is set. */
  readonly secretKeySet: boolean;
  /** `handler.ts` §`mainListenerServesAdmin`: what the Status page says of it, and no check. */
  readonly mainServesAdmin: boolean;
  /**
   * `OYL_INSTANCE_ADMIN_RIDER_PAGES` (#5122, ADR 0130 D-2.10): off, every row
   * of the route table marked `riderPages` answers as a path with no route.
   */
  readonly riderPages: boolean;
  /** The accounts' `moderation.roleOf`, or `undefined` with no accounts. */
  readonly roleOf: ((athleteId: string) => Promise<ModeratorRole | undefined>) | undefined;
  /** Unix milliseconds. */
  readonly now: () => number;
  /** What the operator calls the instance, or `null`. */
  readonly name: string | null;
  readonly limits?: AdminLimits;
  /**
   * `OYL_INSTANCE_ADMIN_LOOPBACK_PORT` (#2643, ADR 0069 D-5): the port the
   * loopback listener is on, at the instance's own name (`host.ts`) — or
   * `undefined`, and there is none.
   */
  readonly loopbackPort?: number;
  /**
   * `OYL_INSTANCE_ADMIN_ADDRESSES` (#2643, ADR 0069 D-5): the only client
   * addresses a TUNNEL sign-in is taken from, read through the trusted
   * proxies; empty or absent, any. Defence in depth for a widened WAF rule,
   * not against the edge.
   */
  readonly addresses?: readonly string[];
  /**
   * The instance's own keys (#2650), for the Keys page: read here, not
   * through `GET /v1/operate/keys`, which the seam never reaches (ADR 0069
   * D-2) — and their card and fingerprint drawn on the LOOPBACK listener
   * only (ADR 0047 D-6). Absent, the page says the keys could not be read.
   */
  readonly instanceKeys?: Pick<InstanceKeys, 'show'>;
  /**
   * The secrets read from the secrets folder (#2781, ADR 0080 D-4): what the
   * emergency kit holds, downloaded on the LOOPBACK listener only, behind a
   * fresh step-up. Absent or empty, no kit is offered: every secret is in
   * `.env`, which is the operator's copy of it.
   */
  readonly kitSecrets?: readonly SecretFromFile[];
  /** Whether a rider's consents are for what is in use now (#5119). Absent, there is no AI here, and none is. */
  readonly consentsInForce?: RiderDataOptions['consentsInForce'];
  /** What the Sign-ins page says is kept here (#5122). Absent, nothing is. */
  readonly signIns?: RiderDataOptions['signIns'];
}

export interface Admin {
  /** Answer a request whose path is `/admin` or under it. `body` is a `POST`'s, read within {@link ADMIN_FORM_LIMIT_BYTES}. */
  handle(
    request: Request,
    body: Uint8Array | null | 'too-large',
    client: ClientInfo,
    seam: AdminSeam,
  ): Promise<Response>;
  /** Write one `admin_refused` entry per kind refused since the last flush, and forget the counts. */
  flushRefusals(): Promise<void>;
  /** Forget every rate-limit key whose window has ended (#892's promise: an address for at most its window). */
  sweepRateLimits(): void;
  readonly rateLimitSweepPeriodMs: number;
  /**
   * What the pages about riders read (#5119): there only with
   * `OYL_INSTANCE_ADMIN_RIDER_PAGES` on and an admin listener to serve them.
   * `handler.ts` §`dispatchRiders` is its one caller.
   */
  readonly riders?: RiderData;
}

/** Whether `pathname` is the admin pages'. */
export function isAdminPath(pathname: string): boolean {
  return pathname === '/admin' || pathname.startsWith('/admin/');
}

const HTML = { 'content-type': 'text/html; charset=utf-8' } as const;

function plainAnswer(
  page: PlainPage,
  status: number,
  extra: Readonly<Record<string, string>> = {},
): Response {
  return adminResponse(plainPage(page), status, { ...HTML, ...extra });
}

/** The policy of a page with the stylesheet in it: the same sheet each time, so hashed once. */
const STANDALONE_POLICY = inlineStylePolicy(ADMIN_STYLE);

/** {@link plainAnswer}, where `/admin/admin.css` is not to be had: at another address, or with no pages. */
export async function standaloneAnswer(page: PlainPage, status: number): Promise<Response> {
  return adminResponse(plainPage(page, true), status, {
    ...HTML,
    'content-security-policy': await STANDALONE_POLICY,
  });
}

/** A ceremony's options, or its refusal, for the page's own script. */
const jsonAnswer = (value: unknown, status: number): Response =>
  adminResponse(JSON.stringify(value), status, { 'content-type': 'application/json' });

const seeOther = (location: string, extra: Readonly<Record<string, string>> = {}): Response =>
  adminResponse(null, 303, { location, ...extra });

/** The page an `/admin` request that threw is answered with: no message, no stack. */
export function adminInternalError(): Promise<Response> {
  return standaloneAnswer(
    {
      title: 'Something went wrong',
      heading: 'Something went wrong',
      text: '<p>The server could not finish this. Nothing was changed. Go back, and try again.</p>',
    },
    500,
  );
}

/** Why the admin pages are unavailable, naming the variable and never its value. */
type Unavailable = 'origin' | 'secret' | 'owner-key' | 'no-owner';

const UNAVAILABLE: Readonly<Record<Unavailable, string>> = {
  origin:
    'OYL_INSTANCE_ORIGIN is not set, so this instance has no accounts, and no owner to sign in.',
  secret:
    'OYL_INSTANCE_SECRET_KEY is not set: the admin pages are served only on an instance that holds keys, as the app’s Operate area is.',
  'owner-key':
    'This instance has no owner to sign in: OYL_INSTANCE_OWNER_KEY is not set, and no owner has claimed it from the app.',
  'no-owner':
    'No account holds the device key OYL_INSTANCE_OWNER_KEY names, or the one the owner’s claim recorded. Sign in to this instance once from the app on that device, then come back.',
};

const unavailable = (why: Unavailable): PlainPage => ({
  title: 'Unavailable',
  heading: 'The admin pages are unavailable',
  text: `<p>${escapeHtml(UNAVAILABLE[why])}</p>`,
});

/** The next step of a page that has no nearer one. */
const ADMIN_PAGES = { path: '/admin', label: 'Go to the admin pages' } as const;

/** What a signed-in page calls the seam with. */
interface PageCall {
  readonly caller: Caller;
  readonly client: ClientInfo;
  readonly seam: AdminSeam;
  /** The page was opened from outside the admin pages (ADR 0130 D-2.8), which its entry says. */
  readonly outside?: boolean;
}

/**
 * Writes the entry of a page that shows `shown` riders, before it is drawn
 * (#5119, ADR 0130 D-6). The page shows them for `'logged'` alone: the
 * session's passkey must answer first (`'ask'`), or the entry could not be
 * written (`'failed'`). For a page that is opened, both throw instead.
 */
type Listed = (
  action: 'accounts_listed' | 'rooms_listed',
  shown: number,
) => Promise<'logged' | 'ask' | 'failed'>;

/**
 * A look-up refused where it was to be logged, because the session's passkey
 * has to answer again: others sent with it used up what its last answer could
 * show (`store/rider-admin.ts`). The page asked for is the check instead.
 */
class PasskeyNeededError extends Error {
  override readonly name = 'PasskeyNeededError';
}

/** The changes whose form holds a reason or a code that somebody typed, which a refusal says is gone. */
const TYPED: ReadonlySet<AdminChange> = new Set([
  'registration_approve',
  'registration_refuse',
  'room_end',
  'rider_suspend',
  'rider_unsuspend',
]);

/**
 * How many names a list of rooms draws. A host who rides too is drawn twice and
 * counts twice: another rider may have the host's name, and the answer holds
 * names alone, so taking the two for one could count too few.
 */
const ridersIn = (rooms: readonly RoomAnswer[]): number =>
  rooms.reduce(
    (sum, { host, riders }) => sum + [host, ...riders].filter((name) => name !== null).length,
    0,
  );

/** The owner, as the seam calls a route for them. */
interface Owner {
  readonly athleteId: string;
  readonly ownerKey: string;
  readonly standing: Caller['standing'];
}

/**
 * A cookie's value from a `Cookie` header, or `undefined` — and `undefined`
 * when the name is there twice (#5122, ADR 0130 D-2.9): a cookie another
 * local server set for `localhost` can reach this listener's name in WebKit,
 * and must never stand in for the real one.
 */
function cookieValue(header: string | null, name: string): string | undefined {
  if (header === null) return undefined;
  const values: string[] = [];
  for (const part of header.split(';')) {
    const at = part.indexOf('=');
    if (at > 0 && part.slice(0, at).trim() === name) values.push(part.slice(at + 1).trim());
  }
  return values.length === 1 ? values[0] : undefined;
}

/** A session token as {@link randomToken} writes 32 bytes: 43 base64url characters. */
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

/** Two strings compared in time that depends on their length alone. */
function sameText(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let difference = 0;
  for (let index = 0; index < a.length; index += 1) {
    difference |= a.charCodeAt(index) ^ b.charCodeAt(index);
  }
  return difference === 0;
}

/** The session's synchronizer token, from its cookie's token (see the header). */
const csrfOf = (token: string): Promise<string> => sha256Hex(`oyl-admin-csrf:${token}`);

/** The form fields of a `POST`, or none. */
function formOf(body: Uint8Array | null): URLSearchParams {
  return new URLSearchParams(body === null ? '' : new TextDecoder().decode(body));
}

/** Which page of Accounts an address asks for: the first, for anything that is no page's number. */
function pageAsked(query: URLSearchParams): number {
  const asked = single(query, 'page') ?? '';
  return /^[1-9][0-9]{0,8}$/.test(asked) ? Number(asked) : 1;
}

/** What the page that asks for the passkey leads back to, beside the route's own path. */
interface CameFrom {
  /** The account one rider's page is about. */
  readonly account?: string | undefined;
  /** Which page of Accounts. */
  readonly page?: number;
  /** The report a suspension answers, by its number. */
  readonly report?: number | null | undefined;
}

/** What came of a change to one rider, in words that may depend on the rider as they are after it. */
interface AfterChange {
  readonly ok: boolean;
  readonly text: (after: RiderAfter | null) => string;
}

/** The report's part of the address of the page to suspend an account. */
const reportQuery = (report: number | null | undefined): string =>
  typeof report === 'number' ? `?report=${String(report)}` : '';

/** A field sent once, or `undefined`. */
function single(form: URLSearchParams, name: string): string | undefined {
  const values = form.getAll(name);
  return values.length === 1 ? values[0] : undefined;
}

/** The base64url of the longest credential id. */
const MAX_CREDENTIAL_ID_TEXT = Math.ceil((MAX_CREDENTIAL_ID_BYTES * 4) / 3);

/** An assertion as the page's script submits it, decoded; `undefined` when it is not one. */
function assertionFrom(
  form: URLSearchParams,
): { readonly credentialId: string; readonly response: AssertionResponse } | undefined {
  const credentialId = single(form, 'credential');
  const parts = ['clientDataJSON', 'authenticatorData', 'signature'].map((name) => {
    const text = single(form, name);
    return text === undefined ? undefined : fromBase64Url(text);
  });
  const [clientDataJSON, authenticatorData, signature] = parts;
  if (
    credentialId === undefined ||
    credentialId.length === 0 ||
    credentialId.length > MAX_CREDENTIAL_ID_TEXT ||
    fromBase64Url(credentialId) === undefined ||
    clientDataJSON === undefined ||
    authenticatorData === undefined ||
    signature === undefined
  ) {
    return undefined;
  }
  return { credentialId, response: { clientDataJSON, authenticatorData, signature } };
}

/** A passkey's name as the owner typed it: trimmed, 1 to 60 characters, no control character. */
function labelFrom(form: URLSearchParams): string | undefined {
  const label = single(form, 'label')?.trim();
  if (label === undefined || label.length === 0 || [...label].length > PASSKEY_LABEL_LIMIT) {
    return undefined;
  }
  // C0, DEL, C1 (the 8-bit CSI among them) and the bidi controls: the CLI prints a label on the host's terminal.
  // eslint-disable-next-line no-control-regex -- the control characters are what is refused
  return /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/.test(label)
    ? undefined
    : label;
}

/** A passkey id as {@link randomHex} writes 8 bytes. */
const PASSKEY_ID = /^[0-9a-f]{16}$/;
const REVOKE_PATH = /^\/admin\/passkeys\/([^/]+)\/revoke$/;
/** One rider's page, its forms, and the page it closes to (#5119). The id is used as it stands in the address, never decoded. */
const RIDER_ADDRESS =
  /^\/admin\/riders\/([^/]+)(?:\/(email|suspend|unsuspend|end-sessions|revoke-device|closed))?$/;

/** The forms of the page to suspend an account, whose typed text is lost where one is refused. */
const LOSES_TEXT: ReadonlySet<string> = new Set([
  '/admin/riders/{id}/suspend',
  '/admin/riders/{id}/unsuspend',
]);

/** The page an address leads back to with an account's id in it. */
const RIDER_PAGE = '/admin/riders/{id}';
const GO_TO_RIDERS = { path: '/admin/riders', label: 'Go to Riders' } as const;
const BACK_TO_RIDER = 'Go back to that rider’s page';
/**
 * How long one rider's page stays open (ADR 0132 D-7): short of the session's idle time, so that the
 * page it closes to is still a signed-in one, with a way back.
 */
const RIDER_PAGE_SECONDS = 12 * 60;
/** How long before that the page says so. */
const RIDER_WARNING_SECONDS = 2 * 60;
/** How long an email address stays on the screen. */
const EMAIL_SECONDS = 2 * 60;
/** How long before a sign-in's own end one rider's page closes, whenever it was opened. */
const BEFORE_THE_END_SECONDS = 60;

/** The admin route table, by path. */
const ROWS: ReadonlyMap<string, AdminRoute> = new Map(
  ADMIN_ROUTES.map((route) => [route.path, route]),
);

const takes = (row: AdminRoute, method: string): boolean =>
  (row.methods as readonly string[]).includes(method);

/**
 * ⚠️ **The six that are answered with no session, and no others** (#5122,
 * ADR 0130 D-2.4). A list here and not a property of a route, so a new route
 * is refused until somebody writes it here AND in `every-route.test.ts`,
 * which holds a copy.
 */
export const WITHOUT_SESSION: ReadonlySet<string> = new Set([
  'GET /admin/sign-in',
  'POST /admin/sign-in',
  'POST /admin/sign-in/passkey-options',
  'POST /admin/sign-in/passkey',
  'GET /admin/admin.css',
  'GET /admin/passkey.js',
]);

/** The paths of those six: another method there is told which it takes, as it says nothing. */
const OPEN_PATHS: ReadonlySet<string> = new Set(
  [...WITHOUT_SESSION].map((asked) => asked.slice(asked.indexOf(' ') + 1)),
);

/** The forms the page's own script posts, which reads a fixed word rather than a page. */
const ASKED_BY_SCRIPT: ReadonlySet<string> = new Set([
  '/admin/sign-in/passkey-options',
  '/admin/passkeys/options',
  '/admin/step-up',
  '/admin/read-check/options',
]);

/** A page of the operator log, as the app's Operate area reads one. */
export const LOG_PAGE_SIZE = 50;

/**
 * A cursor as the log route writes one (`pagination.ts` §`encodeCursor`:
 * base64url, unpadded) and no longer than any it could write. Anything else
 * is refused here, before the seam is called.
 */
const LOG_CURSOR = /^[A-Za-z0-9_-]{1,128}$/;

/** The AI backend page's change behind each of its form targets (#2648). */
const ANALYSIS_ACTIONS: ReadonlyMap<string, AnalysisAction> = new Map([
  ['/admin/analysis/offer', 'analysis_offer'],
  ['/admin/analysis/check', 'analysis_check'],
  ['/admin/analysis/model', 'analysis_model'],
  ['/admin/analysis/address', 'analysis_address'],
  ['/admin/analysis/clear', 'analysis_clear'],
]);

type AnalysisAction = Extract<AdminChange, `analysis_${string}`>;

/** The Accounts page's decision behind each of its form targets (#2646, ADR 0069 D-9). */
const REGISTRATION_ACTIONS: ReadonlyMap<string, RegistrationDecision> = new Map([
  ['/admin/accounts/approve', 'approve'],
  ['/admin/accounts/refuse', 'refuse'],
]);

/** The moderation routes' queue, which the Accounts page lists (ADR 0069 D-9). */
const REGISTRATIONS_ROUTE = '/v1/moderation/registrations';

/**
 * The queue as the route answered it, each rider held to the four details
 * the route declares — or `undefined` for an answer not in that shape.
 */
function registrationsOf(answer: unknown): readonly RegistrationAnswer[] | undefined {
  const list = (answer as { registrations?: unknown } | undefined)?.registrations;
  if (!Array.isArray(list)) return undefined;
  const shown: RegistrationAnswer[] = [];
  for (const each of list) {
    const row = (typeof each === 'object' && each !== null ? each : {}) as Record<string, unknown>;
    const { athleteId, displayName, createdAt, adultConfirmed } = row;
    if (
      typeof athleteId !== 'string' ||
      typeof displayName !== 'string' ||
      typeof createdAt !== 'number' ||
      !Number.isSafeInteger(createdAt) ||
      typeof adultConfirmed !== 'boolean'
    ) {
      return undefined;
    }
    // Only the four: anything else the answer carried is not drawn.
    shown.push({ athleteId, displayName, createdAt, adultConfirmed });
  }
  return shown;
}

/** The backups' route (#2647): the Backups page reads it, and "back up now" posts to it. */
const BACKUPS_ROUTE = '/v1/operate/backups';

const isCount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const isCountOrNull = (value: unknown): value is number | null => value === null || isCount(value);
const isTextOrNull = (value: unknown): value is string | null =>
  value === null || typeof value === 'string';
const OFF_BOX: readonly unknown[] = ['copied', 'failed', 'not-configured'];

/**
 * The backups as the route answered them, each record held to the fields the
 * route declares (`operate/routes.ts` §`backupRecordSchema`) — or `undefined`
 * for an answer not in that shape, which the page says it could not read.
 */
function backupsOf(answer: unknown): BackupsView['backups'] {
  const body = (answer ?? {}) as {
    backups?: unknown;
    offBoxSeparate?: unknown;
    pending?: unknown;
  };
  const pending = body.pending as { requestedAt?: unknown } | null | undefined;
  if (!Array.isArray(body.backups) || pending === undefined) return undefined;
  if (typeof body.offBoxSeparate !== 'boolean') return undefined;
  if (pending !== null && typeof pending.requestedAt !== 'string') return undefined;
  const records: BackupRecordAnswer[] = [];
  for (const each of body.backups) {
    const row = (typeof each === 'object' && each !== null ? each : {}) as Record<string, unknown>;
    const free = (row.freeBytes ?? {}) as Record<string, unknown>;
    const shared =
      isCount(row.id) &&
      typeof row.at === 'string' &&
      isCount(row.ageSeconds) &&
      isCountOrNull(row.intervalSeconds) &&
      typeof row.requested === 'boolean' &&
      isTextOrNull(row.databaseSha256) &&
      isCountOrNull(row.removed) &&
      isCountOrNull(free.backups) &&
      isCountOrNull(free.offBox);
    if (!shared) return undefined;
    const facts = {
      id: row.id as number,
      at: row.at as string,
      ageSeconds: row.ageSeconds as number,
      intervalSeconds: row.intervalSeconds as number | null,
      requested: row.requested as boolean,
      databaseSha256: row.databaseSha256 as string | null,
      removed: row.removed as number | null,
      freeBytes: { backups: free.backups as number | null, offBox: free.offBox as number | null },
    };
    if (row.outcome === 'failed' && typeof row.error === 'string') {
      records.push({ ...facts, outcome: 'failed', error: row.error });
    } else if (
      row.outcome === 'done' &&
      typeof row.snapshot === 'string' &&
      isCount(row.rows) &&
      isCount(row.blobs) &&
      isCount(row.sizeBytes) &&
      OFF_BOX.includes(row.offBox)
    ) {
      records.push({
        ...facts,
        outcome: 'done',
        snapshot: row.snapshot,
        rows: row.rows,
        blobs: row.blobs,
        sizeBytes: row.sizeBytes,
        offBox: row.offBox as 'copied' | 'failed' | 'not-configured',
      });
    } else {
      return undefined;
    }
  }
  return {
    records,
    offBoxSeparate: body.offBoxSeparate,
    pendingSince: pending === null ? null : (pending.requestedAt as string),
  };
}

/** The rooms' route (#2649): the Rooms page reads it, and ends a room at `{roomId}/end`. */
const ROOMS_ROUTE = '/v1/operate/rooms';

/** A room's id as the route takes one in `{roomId}`: what `ATHLETE_ID` is for an athlete. */
const ROOM_ID = /^[A-Za-z0-9_-]{1,128}$/;

const ROOM_KINDS: readonly unknown[] = ['group', 'race', 'lap-race'];
const ROOM_PHASES: readonly unknown[] = ['lobby', 'countdown', 'riding', 'finished'];
const ROOM_VISIBILITIES: readonly unknown[] = ['private', 'public'];
const ROOM_END_REASON_WORDS: readonly string[] = ['abuse', 'stuck', 'maintenance', 'other'];

/**
 * The rooms as the route answered them, each held to the fields the route
 * declares and ONLY those — a rider's place, speed or power, were an answer
 * ever to carry one, is not copied — or `undefined` for an answer not in
 * that shape.
 */
function roomsOf(answer: unknown): readonly RoomAnswer[] | undefined {
  const list = (answer as { rooms?: unknown } | undefined)?.rooms;
  if (!Array.isArray(list)) return undefined;
  const rooms: RoomAnswer[] = [];
  for (const each of list) {
    const row = (typeof each === 'object' && each !== null ? each : {}) as Record<string, unknown>;
    const { roomId, shortCode, kind, visibility, phase, openedAt, host, riders } = row;
    if (
      typeof roomId !== 'string' ||
      typeof shortCode !== 'string' ||
      !ROOM_KINDS.includes(kind) ||
      !ROOM_VISIBILITIES.includes(visibility) ||
      !ROOM_PHASES.includes(phase) ||
      typeof openedAt !== 'string' ||
      !isTextOrNull(host) ||
      !Array.isArray(riders) ||
      !riders.every(isTextOrNull)
    ) {
      return undefined;
    }
    rooms.push({
      roomId,
      shortCode,
      kind: kind as RoomAnswer['kind'],
      visibility: visibility as RoomAnswer['visibility'],
      phase: phase as RoomAnswer['phase'],
      openedAt,
      host,
      riders,
    });
  }
  return rooms;
}

/**
 * The problem lines as the route answered them (#2651), each held to its two
 * fields — or `undefined` for an answer not in that shape. Nothing of a line
 * is changed here: the route's redaction is the only one (#2601's decision).
 */
function problemsOf(answer: unknown): ProblemsView['problems'] {
  const body = (answer ?? {}) as { since?: unknown; lines?: unknown };
  if (typeof body.since !== 'string' || !Array.isArray(body.lines)) return undefined;
  const lines: ProblemAnswer[] = [];
  for (const each of body.lines) {
    const row = (typeof each === 'object' && each !== null ? each : {}) as Record<string, unknown>;
    if (typeof row.at !== 'string' || typeof row.line !== 'string') return undefined;
    lines.push({ at: row.at, line: row.line });
  }
  return { since: body.since, lines };
}

/** A refusal's own sentence, as the route wrote it, or `null`. */
async function messageOf(answer: Response): Promise<string | null> {
  try {
    const message = ((await answer.json()) as { error?: { message?: unknown } }).error?.message;
    return typeof message === 'string' ? message : null;
  } catch {
    return null;
  }
}

/** The analysis settings' route: the AI backend page reads and changes them there. */
const ANALYSIS_ROUTE = '/v1/operate/analysis';

/** Which settings field each switch is, as `POST /v1/operate/analysis` takes it. */
const OFFER_FIELD: Readonly<Record<AnalysisOffer, 'offerLocal' | 'othersLocal' | 'offerHosted'>> = {
  local: 'offerLocal',
  others: 'othersLocal',
  hosted: 'offerHosted',
};

/** One change's route call (ADR 0069 D-2): a fixed method and path, and a body built here. */
interface AnalysisCall {
  readonly method: 'POST' | 'DELETE';
  readonly path: string;
  readonly body?: Readonly<Record<string, unknown>>;
  /** What the settings read back after it must hold, for a save. */
  readonly holds?: OperateAnalysisChange;
  /** What the settings read back after it must show, where `holds` has no field for it. */
  readonly readBack?: (after: OperateAnalysisAnswer) => boolean;
}

/**
 * The route call a checked form's fields map to, or `undefined` for a form
 * that names no change: a switch and `on`/`off` from the closed lists, and
 * a model or an address as the owner typed or picked it — the route checks
 * those (the local-address rule, ADR 0040 D-6, among them).
 */
function analysisCall(
  action: AnalysisAction,
  fields: Readonly<Record<string, string>>,
): AnalysisCall | undefined {
  switch (action) {
    case 'analysis_offer': {
      const { offer, on } = fields;
      if (offer === undefined || !Object.hasOwn(OFFER_FIELD, offer)) return undefined;
      if (on !== 'on' && on !== 'off') return undefined;
      const change = { [OFFER_FIELD[offer as AnalysisOffer]]: on === 'on' };
      return { method: 'POST', path: ANALYSIS_ROUTE, body: change, holds: change };
    }
    case 'analysis_check':
      return { method: 'POST', path: `${ANALYSIS_ROUTE}/check`, body: { model: fields.model } };
    case 'analysis_model':
      return {
        method: 'POST',
        path: ANALYSIS_ROUTE,
        body: { localModel: fields.localModel },
        holds: { localModel: fields.localModel?.trim() ?? null },
      };
    case 'analysis_address':
      return {
        method: 'POST',
        path: ANALYSIS_ROUTE,
        body: { localUrl: fields.localUrl },
        // The address is the app's own now, and there is one (the route may write it in its own form).
        readBack: (after) => after.local.setIn === 'app' && after.local.url !== null,
      };
    case 'analysis_clear':
      return {
        method: 'DELETE',
        path: ANALYSIS_ROUTE,
        // Nothing is held in the app any more: the address, model and reasoning are the .env's.
        readBack: (after) => after.local.setIn !== 'app',
      };
  }
}

/** The first field problem a route's `validation_failed` names, when it is one of the routes' own codes. */
async function problemOf(answer: Response): Promise<string | null> {
  try {
    const body = (await answer.json()) as { error?: { fields?: { problem?: unknown }[] } };
    const problem = body.error?.fields?.[0]?.problem;
    return isSaveProblem(problem) ? problem : null;
  } catch {
    return null;
  }
}

/** A tool check's outcome as the route answered it, or `null`. */
async function outcomeOf(answer: Response): Promise<OperateToolCheckOutcome | null> {
  if (answer.status !== 200) return null;
  try {
    const outcome = ((await answer.json()) as { outcome?: unknown }).outcome;
    return typeof outcome === 'string' && TOOL_CHECK_WORDS.includes(outcome)
      ? (outcome as OperateToolCheckOutcome)
      : null;
  } catch {
    return null;
  }
}

const TOOL_CHECK_WORDS: readonly string[] = [
  'tools-ok',
  'no-tool-call',
  'does-not-support-tools',
  'server-error',
  'not-local',
  'out-of-time',
  'stopped',
  'no-address',
  'busy',
];

export function createAdmin(options: AdminOptions): Admin {
  const { store } = options;
  const limits = { ...DEFAULT_ADMIN_LIMITS, ...options.limits };
  // Each swept as it is made (#4469): no list to leave one off.
  const rateLimiters = createRateLimiters(options.now);
  const perAddress = rateLimiters.make(limits.perAddress);
  const overall = rateLimiters.make(limits.overall);
  const stepUps = rateLimiters.make(limits.stepUpPerSession);
  const reads = rateLimiters.make(limits.readsPerSession);
  const searches = rateLimiters.make(limits.searchesPerSession);
  const seconds = (): number => Math.floor(options.now() / 1000);
  const expected = options.origin === null ? null : new URL(options.origin);
  /** Refusals since the last flush, by listener's source and kind. */
  const refused = new Map<`${AdminSource}:${AdminRefusal}`, number>();
  const title = options.name === null ? 'this instance' : options.name;
  const allowed = new Set((options.addresses ?? []).map((address) => addressKey(address)));

  async function ownerNow(): Promise<Owner | Unavailable> {
    if (expected === null || options.roleOf === undefined) return 'origin';
    if (!options.secretKeySet) return 'secret';
    // The owner key (ADR 0080 D-3): the environment's, else the claimed one,
    // read on every request so a claim or a reset applies at once (#2782).
    const ownerKey = options.ownerKey ?? (await store.claimedOwnerKey());
    if (ownerKey === undefined) return 'owner-key';
    const key = await store.findDeviceKey(ownerKey);
    if (key === undefined) return 'no-owner';
    // The accounts' own rule (#2602): the athlete holds the key, unrevoked.
    if ((await options.roleOf(key.athleteId)) !== 'owner') return 'no-owner';
    const athlete = await store.getAthlete(key.athleteId);
    if (athlete === undefined) return 'no-owner';
    return {
      athleteId: key.athleteId,
      ownerKey,
      standing:
        athlete.suspendedAt !== null
          ? 'suspended'
          : athlete.registrationState === 'pending'
            ? 'pending'
            : 'active',
    };
  }

  /** The route's JSON when it answered 200, or `undefined`. */
  async function read(
    seam: AdminSeam,
    path: string,
    caller: Caller,
    client: ClientInfo,
  ): Promise<unknown> {
    return (await readWithStatus(seam, path, caller, client)).body;
  }

  /** {@link read}, with the status the route answered, for a page that tells one refusal from another. */
  async function readWithStatus(
    seam: AdminSeam,
    path: string,
    caller: Caller,
    client: ClientInfo,
  ): Promise<{ readonly status: number; readonly body: unknown }> {
    const answer = await seam.dispatch('GET', path, caller, client);
    if (answer.status !== 200) return { status: answer.status, body: undefined };
    try {
      return { status: 200, body: await answer.json() };
    } catch {
      return { status: 200, body: undefined };
    }
  }

  /**
   * The AI backend (#2648): `GET /v1/operate/analysis`, its models and its
   * jobs, drawn in the app panel's words. `noticeFor` says what the change
   * just made says, given the settings read back after it.
   */
  async function analysisPage(
    view: PageCall,
    shell: ShellView,
    strength: AdminSessionRecord['strength'],
    noticeFor: (after: OperateAnalysisAnswer | undefined) => AnalysisNotice | null,
  ): Promise<string> {
    const objectOr = <T>(answer: unknown): T | undefined =>
      typeof answer === 'object' && answer !== null ? (answer as T) : undefined;
    const [analysis, models, jobs] = await Promise.all([
      read(view.seam, ANALYSIS_ROUTE, view.caller, view.client),
      read(view.seam, `${ANALYSIS_ROUTE}/models`, view.caller, view.client),
      read(view.seam, `${ANALYSIS_ROUTE}/jobs`, view.caller, view.client),
    ]);
    const settings = objectOr<OperateAnalysisAnswer>(analysis);
    const drawn = {
      analysis: settings,
      models: objectOr<OperateLocalModelsAnswer>(models),
      jobs: objectOr<OperateJobsAnswer>(jobs),
      strength,
      csrf: shell.csrf,
      notice: noticeFor(settings),
    };
    let body: string;
    try {
      body = analysisBody(drawn);
    } catch {
      // An answer not in the route's shape is as good as none.
      body = analysisBody({ ...drawn, analysis: undefined, models: undefined, jobs: undefined });
    }
    return shellPage(shell, 'AI backend', body, true);
  }

  /**
   * Accounts (#2646, ADR 0069 D-9): `GET /v1/operate/status`'s counts and
   * mode, and `GET /v1/moderation/registrations`' queue, both read as the
   * owner through the seam on every load — never kept from one to the next.
   * It draws, logs and counts the riders of page `asked` of the queue alone,
   * and past the last page, which a decision can empty, those of the last.
   */
  async function accountsPage(
    view: PageCall,
    shell: ShellView,
    strength: AdminSessionRecord['strength'],
    asked: number,
    noticeFor: (registrations: readonly RegistrationAnswer[] | undefined) => AccountsNotice | null,
    listed: Listed,
  ): Promise<string> {
    const [statusAnswer, queueAnswer] = await Promise.all([
      read(view.seam, '/v1/operate/status', view.caller, view.client),
      read(view.seam, REGISTRATIONS_ROUTE, view.caller, view.client),
    ]);
    const status =
      typeof statusAnswer === 'object' && statusAnswer !== null
        ? (statusAnswer as OperateStatusAnswer)
        : undefined;
    const found = registrationsOf(queueAnswer);
    const total = found?.length ?? 0;
    const page = Math.min(asked, waitingPages(total));
    const shown = found?.slice((page - 1) * WAITING_SHOWN, page * WAITING_SHOWN);
    const listing = await listed('accounts_listed', shown?.length ?? 0);
    const drawn = {
      status,
      registrations: listing === 'logged' ? shown : undefined,
      waiting: { total, page },
      asks: listing === 'ask',
      strength,
      csrf: shell.csrf,
      // The outcome is read back whether or not the page may show who still waits.
      notice: noticeFor(found),
      reasonLimit: MAXIMUM_REASON_LENGTH,
    };
    let body: string;
    try {
      body = accountsBody(drawn);
    } catch {
      // An answer not in the route's shape is as good as none.
      body = accountsBody({ ...drawn, status: undefined });
    }
    return shellPage(shell, 'Accounts', body, true);
  }

  /**
   * Backups (#2647): `GET /v1/operate/backups`, read as the owner through
   * the seam on every load. `noticeFor` says what the last "back up now"
   * came to, given the backups read back after it. `all` lists every record,
   * where the page otherwise lists the newest (#2771).
   */
  async function backupsPage(
    view: PageCall,
    shell: ShellView,
    strength: AdminSessionRecord['strength'],
    noticeFor: (backups: BackupsView['backups']) => BackupsNotice | null,
    all = false,
  ): Promise<string> {
    const backups = backupsOf(await read(view.seam, BACKUPS_ROUTE, view.caller, view.client));
    const drawn = { backups, strength, csrf: shell.csrf, notice: noticeFor(backups), all };
    let body: string;
    try {
      body = backupsBody(drawn);
    } catch {
      body = backupsBody({ ...drawn, backups: undefined });
    }
    return shellPage(shell, 'Backups', body, true);
  }

  /**
   * Rooms (#2649): `GET /v1/operate/rooms`, read as the owner through the
   * seam on every load. `noticeFor` says what the last End room came to,
   * given the rooms read back after it.
   */
  async function roomsPage(
    view: PageCall,
    shell: ShellView,
    strength: AdminSessionRecord['strength'],
    noticeFor: (rooms: readonly RoomAnswer[] | undefined) => { readonly ended: boolean } | null,
    listed: Listed,
  ): Promise<string> {
    const found = roomsOf(await read(view.seam, ROOMS_ROUTE, view.caller, view.client));
    const listing = await listed('rooms_listed', ridersIn(found ?? []));
    const drawn = {
      rooms: listing === 'logged' ? found : undefined,
      asks: listing === 'ask',
      strength,
      csrf: shell.csrf,
      // As on Accounts: the outcome is read back whether or not the rooms may be shown.
      notice: noticeFor(found),
    };
    let body: string;
    try {
      body = roomsBody(drawn);
    } catch {
      body = roomsBody({ ...drawn, rooms: undefined });
    }
    return shellPage(shell, 'Rooms', body, true);
  }

  /**
   * Keys (#2650): the keys' state, read on every load, and — only when
   * `onServer`, which only the loopback listener's place passes — the card
   * and its fingerprint, whole. Through the tunnel neither is handed to the
   * renderer.
   */
  async function keysPage(
    shell: ShellView,
    strength: AdminSessionRecord['strength'],
    onServer: boolean,
    noticeFor: (serial: number | null) => KeysNotice | null,
  ): Promise<string> {
    const shown =
      options.instanceKeys === undefined ? undefined : await keysView(options.instanceKeys);
    const keys =
      shown === undefined
        ? undefined
        : {
            state: shown.state,
            current:
              shown.current === null
                ? null
                : {
                    serial: shown.current.serial,
                    createdAt: new Date(shown.current.createdAt * 1000).toISOString(),
                    rotatesAt: new Date(shown.current.rotatesAt * 1000).toISOString(),
                  },
            olderHeld: shown.olderHeld,
          };
    const card =
      onServer && shown?.card != null && shown.fingerprint !== null
        ? { card: shown.card, fingerprint: shown.fingerprint }
        : null;
    const body = keysBody({
      keys,
      card,
      onServer,
      kit: onServer && (options.kitSecrets ?? []).length > 0,
      strength,
      csrf: shell.csrf,
      notice: noticeFor(shown?.current?.serial ?? null),
    });
    return shellPage(shell, 'Keys', body, true);
  }

  /** Status: `GET /v1/operate/status`'s answer, drawn as operate-text's rows. */
  async function statusPage(view: PageCall, shell: ShellView, address: string): Promise<string> {
    const answer = await read(view.seam, '/v1/operate/status', view.caller, view.client);
    const status =
      typeof answer === 'object' && answer !== null ? (answer as OperateStatusAnswer) : undefined;
    let body: string;
    try {
      body = statusBody(status, options.now());
    } catch {
      // An answer not in the route's shape is as good as none.
      body = statusBody(undefined, options.now());
    }
    return shellPage(
      shell,
      'Status',
      `${body}\n${mainAddressLine(options.mainServesAdmin, address)}`,
    );
  }

  /** The operator log: one page of `GET /v1/operate/log`, newest first, older by the route's cursor. */
  async function logPage(view: PageCall, shell: ShellView, cursor: string | null): Promise<string> {
    let shown: LogView;
    if (cursor !== null && !LOG_CURSOR.test(cursor)) {
      shown = { kind: 'bad-cursor' };
    } else {
      const query = new URLSearchParams({ limit: String(LOG_PAGE_SIZE) });
      if (cursor !== null) query.set('cursor', cursor);
      const { status, body: answer } = await readWithStatus(
        view.seam,
        `/v1/operate/log?${query.toString()}`,
        view.caller,
        view.client,
      );
      const page = answer as { entries?: unknown; cursor?: unknown } | undefined;
      shown =
        typeof page === 'object' &&
        page !== null &&
        Array.isArray(page.entries) &&
        (page.cursor === null || typeof page.cursor === 'string')
          ? {
              kind: 'page',
              entries: page.entries.map((entry): LogEntryAnswer => {
                const row = (typeof entry === 'object' && entry !== null ? entry : {}) as Record<
                  string,
                  unknown
                >;
                return {
                  id: row.id,
                  at: row.at,
                  source: row.source,
                  action: row.action,
                  detail: row.detail,
                  outcome: row.outcome,
                };
              }),
              older: page.cursor,
              newest: cursor === null,
            }
          : // Only the route's own refusal (400, validation_failed) says the cursor is not ours;
            // any other failed read is an unreadable log, whichever page was asked for.
            cursor !== null && status === 400
            ? { kind: 'bad-cursor' }
            : { kind: 'unreadable' };
    }
    return shellPage(shell, 'Operator log', logBody(shown));
  }

  /**
   * The admin pages as one listener serves them (#2643, ADR 0069 D-4, D-5):
   * its origin, `Host`, RP ID, cookie and operator log source. A session or
   * a passkey of one listener is nothing on the other. `served` is where this
   * listener's pages are. `origin` is the
   * tunnel's `OYL_INSTANCE_ORIGIN`, set: {@link Admin.handle} says the pages
   * are unavailable without it before it gets here.
   */
  function placeFor(listener: AdminListener, origin: URL, served: URL): AdminSeamHandler {
    const place = { origin: served.origin, host: served.host, rpId: served.hostname };
    const here = { listener, riderPages: options.riderPages };
    const source: AdminSource = listener === 'loopback' ? 'admin_loopback' : 'admin_tunnel';
    const cookieName = listener === 'loopback' ? LOOPBACK_COOKIE : ADMIN_COOKIE;
    // The tunnel's is `__Host-` and `Secure`; the loopback's neither, because
    // WebKit keeps neither on `http://localhost` (#2643's probe).
    const attributes =
      listener === 'loopback'
        ? 'HttpOnly; SameSite=Strict; Path=/'
        : 'Secure; HttpOnly; SameSite=Strict; Path=/';
    const cookieFor = (token: string): string => `${cookieName}=${token}; ${attributes}`;
    const CLEARED_COOKIE = `${cookieName}=; ${attributes}; Max-Age=0`;
    const refuse = (kind: AdminRefusal): void => {
      const key = `${source}:${kind}` as const;
      refused.set(key, (refused.get(key) ?? 0) + 1);
    };

    /** The presented cookie's token and its hash, when it is the shape of one. */
    async function presented(
      request: Request,
    ): Promise<{ token: string; sha: string } | undefined> {
      const token = cookieValue(request.headers.get('cookie'), cookieName);
      if (token === undefined || !TOKEN.test(token)) return undefined;
      return { token, sha: await sha256Hex(token) };
    }

    interface Session {
      readonly record: FoundAdminSession;
      readonly token: string;
    }

    /**
     * The live session the request carries; or `undefined`, and a session
     * that is over — idle, too old, no longer the current owner's, or opened
     * by a passkey that is revoked or was made for another name — is ended on
     * the way. ⚠️ It does not restart the idle clock: a request that is
     * refused must not (ADR 0130 D-2.8), so {@link used} does, past the checks.
     */
    async function sessionOf(request: Request, owner: Owner): Promise<Session | undefined> {
      const cookie = await presented(request);
      if (cookie === undefined) return undefined;
      const record = await store.findAdminSession(cookie.sha);
      if (record === undefined) return undefined;
      const at = seconds();
      const live =
        record.expiresAt > at &&
        record.lastSeenAt + ADMIN_IDLE_SECONDS > at &&
        record.listener === listener &&
        record.ownerKey === owner.ownerKey &&
        record.athleteId === owner.athleteId &&
        (record.strength === 'code' ||
          (record.passkey !== null && usableHere(record.passkey, owner, false)));
      if (!live) {
        await store.endAdminSession(cookie.sha);
        return undefined;
      }
      return { record, token: cookie.token };
    }

    /** The session was used: its idle clock starts again. */
    const used = (session: Session): Promise<void> =>
      store.touchAdminSession(session.record.tokenSha256, seconds());

    /** Layer 3: the request came from this origin's own page. */
    function fromOurPage(request: Request): boolean {
      if (request.headers.get('origin') !== place.origin) return false;
      const site = request.headers.get('sec-fetch-site');
      return site === null || site === 'same-origin';
    }

    /** The WebAuthn RP ID and origin of this listener (ADR 0069 D-1). */
    function relyingParty(): { readonly rpId: string; readonly origin: string } {
      return { rpId: place.rpId, origin: place.origin };
    }

    /** A sign-in attempt counted, per address and in all, BEFORE anything is looked up. */
    function attemptAllowed(client: ClientInfo): boolean {
      const addressAllowed = perAddress.allow(clientKey(client.address));
      return addressAllowed && overall.allow('all');
    }

    /**
     * The optional allowlist (ADR 0069 D-5): a TUNNEL sign-in only from an
     * address `OYL_INSTANCE_ADMIN_ADDRESSES` names, read through the trusted
     * proxies; the loopback listener is not asked. Checked before any code or
     * passkey is looked at.
     */
    function addressListed(client: ClientInfo): boolean {
      if (listener === 'loopback' || allowed.size === 0) return true;
      return client.address !== null && allowed.has(addressKey(client.address));
    }

    const notListed = (): Response =>
      plainAnswer(
        {
          title: 'Not from here',
          heading: 'Not signed in',
          text: '<p>This instance takes an admin sign-in through the tunnel only from the addresses its operator listed. Sign in on the server machine instead.</p>',
        },
        403,
      );

    const tooMany = (): Response =>
      plainAnswer(
        {
          title: 'Too many attempts',
          heading: 'Too many sign-in attempts',
          text: '<p>Wait a minute, then try again.</p>',
          next: { path: '/admin/sign-in', label: 'Go to the sign-in page' },
        },
        429,
        { 'retry-after': '60' },
      );

    const signInAnswer = (notice: SignInNotice, status: number): Response =>
      adminResponse(signInPage(options.name, notice), status, HTML);

    const refusedForm = (): Response =>
      plainAnswer(
        {
          title: 'Not accepted',
          heading: 'That form was not accepted',
          text: '<p>It did not come from this instance’s own admin page, so nothing was changed. Go back to the admin pages and try again.</p>',
          next: ADMIN_PAGES,
        },
        403,
      );

    /** A form from somebody with no live session: one page, whatever was asked for. */
    const signInFirst = (): Response => plainAnswer(NOT_SIGNED_IN, 403);

    const notOpenedHere = (): Response => plainAnswer(NOT_OPENED_HERE, 403);

    const nothingChanged = (
      status: number,
      why: string,
      back: { readonly path: string; readonly what: string } = {
        path: '/admin/passkeys',
        what: 'the passkeys',
      },
    ): Response =>
      plainAnswer(
        {
          title: 'Nothing changed',
          heading: 'Nothing was changed',
          text: `<p>${escapeHtml(why)}</p>`,
          next: { path: back.path, label: `Go back to ${back.what}` },
        },
        status,
      );

    /** Whether `form` carries the session's own CSRF token, once. */
    async function carriesToken(form: URLSearchParams, session: Session): Promise<boolean> {
      const sent = single(form, 'csrf');
      return sent !== undefined && sameText(await sha256Hex(sent), session.record.csrfSha256);
    }

    /** What a refusal answers where the page's own script asked, with `status`; else `page`. */
    const refusalOf = (
      scripted: boolean,
      word: string,
      status: number,
      page: () => Response,
    ): Response => (scripted ? jsonAnswer({ error: word }, status) : page());

    /**
     * Whether a signed-in `GET` was opened by the pages, by a typed address or
     * by a bookmark (#5122, ADR 0130 D-2.8), by the header every browser the
     * pages work in sends. Absent or anything else is another site, another
     * port of this computer, or no browser. One rider's page is opened by the
     * pages alone (`admin-routes.ts` §`fromPagesOnly`).
     */
    function openedHere(request: Request, row: AdminRoute): boolean {
      const site = request.headers.get('sec-fetch-site');
      return site === 'same-origin' || (site === 'none' && row.fromPagesOnly !== true);
    }

    /** Whether the passkey that opened the session is confirmed on the host NOW (ADR 0130 D-2.6). */
    const confirmed = (session: Session): boolean =>
      session.record.strength === 'passkey' &&
      session.record.passkey !== null &&
      session.record.passkey.confirmedAt !== null;

    /** Whether that passkey has answered in this session lately (ADR 0130 D-2.7). */
    function fresh(session: Session): boolean {
      const answered = session.record.passkeyAnsweredAt;
      if (answered === null) return false;
      const ago = seconds() - answered;
      // A time still to come is a clock set back: it proves nothing.
      return ago >= 0 && ago < READ_CHECK_SECONDS;
    }

    /** A signed-in page that says one thing, the same whichever route it answers. */
    const saying = async (
      session: Session,
      heading: string,
      body: (csrf: string) => string,
      status: number,
      script = false,
    ): Promise<Response> => {
      const shell = await shellOf('', session);
      return adminResponse(shellPage(shell, heading, body(shell.csrf), script), status, HTML);
    };

    /**
     * Checks 7 to 9 of ADR 0130 D-2's order, for a route that names a rider:
     * a passkey the host confirmed, that answered in this session lately, and
     * no more than so many a minute. Answers the refusal, or `undefined`.
     * A change with an answer of its own is not asked for the second
     * ({@link AdminRoute.ownAnswer}): `gatedChange` decides it, and
     * {@link listingAfterChange} what it is answered with.
     */
    async function mayNotReadRiders(
      session: Session,
      row: AdminRoute,
      posted: boolean,
      from: CameFrom,
    ): Promise<Response | undefined> {
      if (!confirmed(session)) {
        refuse('read_locked');
        return saying(session, NEEDS_PASSKEY_HEADING, () => needsPasskeyBody(), 403);
      }
      if (row.ownAnswer !== true && !fresh(session)) {
        return askForPasskey(session, row, posted, from);
      }
      return reads.allow(session.record.tokenSha256)
        ? undefined
        : tooManyPages(row.ownAnswer === true || (posted && LOSES_TEXT.has(row.path)));
    }

    /**
     * The page that asks for the passkey, in place of the one `row` names,
     * which is where it leads back to: for one rider's page, with the id of
     * its account, kept only when it has the shape of one, for the page to
     * suspend it with the report's number too, and for Accounts to the page of
     * it that was asked for.
     */
    async function askForPasskey(
      session: Session,
      row: AdminRoute,
      posted: boolean,
      { account, page, report }: CameFrom,
    ): Promise<Response> {
      refuse('read_locked');
      await store.noteAdminReadPage(
        session.record.tokenSha256,
        page === undefined ? `${row.page ?? row.path}${reportQuery(report)}` : accountsPath(page),
        account !== undefined && ATHLETE_ID.test(account) ? account : null,
      );
      return saying(session, READ_CHECK_HEADING, (csrf) => readCheckBody(csrf, posted), 403, true);
    }

    /** {@link askForPasskey}, for a page that learnt it only where it was to be logged. */
    const orAsk =
      (session: Session, row: AdminRoute, posted: boolean, from: CameFrom) => (error: unknown) => {
        if (error instanceof PasskeyNeededError) {
          return askForPasskey(session, row, posted, from);
        }
        throw error;
      };

    /** `change`: a change was sent, with a reason or a code that somebody typed. */
    const tooManyPages = (change = false): Response =>
      plainAnswer(
        {
          title: 'Too many pages',
          heading: 'Too many pages at once',
          text:
            '<p>Many pages that show information about riders were opened in a short time. Wait a minute, then try again.</p>' +
            (change ? `<p>Nothing was changed. ${TYPE_IT_AGAIN_TEXT}</p>` : ''),
          next: { path: ADMIN_LANDING, label: 'Go to Status' },
        },
        429,
        { 'retry-after': '60' },
      );

    /**
     * The entry of a look-up on Accounts or Rooms (#5119, ADR 0130 D-6),
     * whether or not the pages about riders are switched on. One that cannot
     * be written throws, and the page is the 500.
     */
    const listing =
      (view: PageCall): Listed =>
      async (action, shown) => {
        const answer = await store.recordListing(
          {
            owner: { athleteId: view.caller.athleteId, ownerKey: view.caller.deviceKey },
            tokenSha256: view.caller.tokenSha256,
            source,
            at: seconds(),
            outside: view.outside === true,
            answerLasts: READ_CHECK_SECONDS,
          },
          action,
          shown,
        );
        if (answer === 'ask') throw new PasskeyNeededError();
        return answer;
      };

    /**
     * {@link listing}, for the page a change is answered with: the change is
     * made by then, and the 500 and the check both say that nothing was, so a
     * page that cannot be logged, or needs the passkey, is drawn with no rider.
     * The second holds the check in their place, and it leads back to `page`.
     */
    const listingAfterChange =
      (view: PageCall, session: Session, page: string): Listed =>
      async (action, shown) => {
        try {
          return await listing(view)(action, shown);
        } catch (error) {
          if (!(error instanceof PasskeyNeededError)) return 'failed';
          // The change is made: where the check leads back to may not turn its page into an error.
          await store
            .noteAdminReadPage(session.record.tokenSha256, page, null)
            .catch(() => undefined);
          return 'ask';
        }
      };

    /** What the Riders page's address asks for: these three fields, each at most once, and no other. */
    function listAsked(query: URLSearchParams): RidersQuery | undefined {
      const known = ['state', 'sort', 'after'];
      if ([...query.keys()].some((name) => !known.includes(name))) return undefined;
      return ridersAsked(query, null);
    }

    /** What the page's form asks for. Names are kept in NFC, so they are looked for in it. */
    function searchAsked(form: URLSearchParams): RidersQuery | undefined {
      const words = single(form, 'words')?.normalize('NFC').trim();
      return words === undefined ? undefined : ridersAsked(form, words === '' ? null : words);
    }

    /** The form's answer: the list itself or, with no words to keep out of an address, its address. */
    async function ridersFound(
      view: PageCall,
      session: Session,
      query: RidersQuery | undefined,
    ): Promise<Response> {
      if (query === undefined || query.search !== null) return ridersPage(view, session, query);
      const { state, sort } = query;
      return seeOther(
        `/admin/riders?${new URLSearchParams({ ...(state === null ? {} : { state }), sort }).toString()}`,
      );
    }

    function ridersAsked(fields: URLSearchParams, search: string | null): RidersQuery | undefined {
      const names = [...fields.keys()];
      if (new Set(names).size < names.length) return undefined;
      const state = fields.get('state') ?? '';
      const sort = fields.get('sort') ?? 'newest';
      if ((state !== '' && !isRiderState(state)) || !isRiderSort(sort)) return undefined;
      return { state: state === '' ? null : state, sort, search, after: fields.get('after') };
    }

    const noSuchList = (): Response =>
      plainAnswer(
        {
          title: 'Not a list of riders',
          heading: 'There is no such list',
          text: '<p>This address or form does not ask for a list this page can show.</p>',
          next: GO_TO_RIDERS,
        },
        400,
      );

    /** After a refusal at the riders' own seam: when the session's passkey no longer answers for it, that is why. */
    async function askIfNeeded(session: Session): Promise<void> {
      const now = await store.findAdminSession(session.record.tokenSha256);
      if (now !== undefined && !fresh({ ...session, record: now })) throw new PasskeyNeededError();
    }

    /** Which list one rider's page goes on in, and from where; `undefined` for any other query. */
    function riderAsked(query: URLSearchParams): RiderCall['body'] | undefined {
      const names = [...query.keys()];
      if (names.length === 0) return { list: null, before: null };
      if (names.length !== 2 || !query.has('list') || !query.has('before')) return undefined;
      const before = query.get('before') ?? '';
      return /^[1-9][0-9]{0,15}$/.test(before)
        ? { list: query.get('list'), before: Number(before) }
        : undefined;
    }

    /**
     * One rider (#5119, ADR 0130 D-7), or, for `email`, the same page with
     * their addresses on it, in this one answer. Every id with no account has
     * the same answer. The page closes by itself, by its header: the script
     * says so before, and hides an address first where it can.
     */
    async function riderPage(
      view: PageCall,
      session: Session,
      id: string,
      asked: RiderCall['body'] | 'email' | undefined,
      notice: AfterChange | null = null,
    ): Promise<Response> {
      if (asked === undefined) return noSuchList();
      const page = riderPath(id);
      const answer = await view.seam.riders(
        'POST',
        asked === 'email' ? RIDER_EMAIL_DATA_ROUTE : RIDER_DATA_ROUTE,
        view.client,
        {
          caller: view.caller,
          outside: false,
          body: { ...(asked === 'email' ? {} : asked), id },
        },
      );
      switch (answer.status) {
        case 200:
          break;
        case 400:
          return noSuchList();
        case 410:
          return noSuchAccount();
        case 409:
          return plainAnswer(
            {
              title: 'Not shown',
              heading: 'The email addresses were not shown',
              text: `<p>${EMAIL_MANY_TEXT}</p>`,
              next: { path: page, label: BACK_TO_RIDER },
            },
            409,
          );
        case 429:
          return plainAnswer(
            {
              title: 'Not shown',
              heading: 'The email address was not shown',
              text: `<p>${EMAIL_LIMIT_TEXT}</p>`,
              next: { path: page, label: BACK_TO_RIDER },
            },
            429,
            { 'retry-after': String(((await answer.json()) as { readonly wait: number }).wait) },
          );
        default:
          return riderNotRead(session);
      }
      const shell = await shellOf('/admin/riders', session);
      const { readAt, record, inForce, moderator, addresses } = (await answer.json()) as {
        readonly readAt: number;
        readonly record: RiderRecord;
        readonly inForce: ConsentsInForce;
        readonly moderator: boolean;
        readonly addresses?: readonly ShownAddress[];
      };
      const older = asked === 'email' ? null : (asked.list as RiderList | null);
      const closing = closingOf(
        session,
        id,
        older === null
          ? page
          : `${page}?${new URLSearchParams({ list: older, before: String((asked as RiderCall['body']).before) }).toString()}`,
      );
      const body = riderBody({
        csrf: shell.csrf,
        readAt,
        record,
        inForce,
        addresses: addresses ?? null,
        older,
        closing,
        who: whose(view, id, moderator),
        notice:
          notice === null
            ? null
            : {
                ok: notice.ok,
                text: notice.text({
                  state: record.rider.state,
                  who: whose(view, id, moderator),
                }),
              },
      });
      return adminResponse(shellPage(shell, RIDER_HEADING, body, true), 200, {
        ...HTML,
        // Where the script runs it takes this over, and hides the address in its place.
        refresh: `${String(asked === 'email' ? Math.min(EMAIL_SECONDS, closing.closes) : closing.closes)};url=${closing.closed}`,
      });
    }

    const whose = (view: PageCall, id: string, moderator: boolean): RiderView['who'] =>
      id === view.caller.athleteId ? 'own' : moderator ? 'moderator' : 'rider';

    const noSuchAccount = (): Response =>
      plainAnswer(
        {
          title: 'No such account',
          heading: 'There is no such account',
          text: '<p>No account on this server has the id in this address.</p>',
          next: GO_TO_RIDERS,
        },
        404,
      );

    /** The riders' seam refused: for the passkey, or for what no page says. */
    async function riderNotRead(session: Session): Promise<Response> {
      await askIfNeeded(session);
      return plainAnswer(
        {
          title: 'Not read',
          heading: 'This rider could not be read',
          text: '<p>Nothing was changed. Try again.</p>',
          next: GO_TO_RIDERS,
        },
        503,
      );
    }

    /** When a page about the rider `id` closes, `stay` being its own address. */
    function closingOf(session: Session, id: string, stay: string): Closing {
      // Never as late as the sign-in's own end, two hours after it began.
      const left = session.record.expiresAt - seconds();
      const closes = Math.min(
        RIDER_PAGE_SECONDS,
        Math.max(left - BEFORE_THE_END_SECONDS, Math.ceil(left / 2)),
      );
      return {
        closes,
        warns: Math.max(0, closes - RIDER_WARNING_SECONDS),
        hides: EMAIL_SECONDS,
        closed: `${riderPath(id)}/closed`,
        stay: closes < RIDER_PAGE_SECONDS ? null : stay,
      };
    }

    /**
     * The page of its own that suspends one rider's account, or lifts that
     * (#5119). Its form is sent with the session's own answer of the passkey
     * still good, as every form that names a rider is, and what was typed is
     * lost where it is not. So the page opens only on an answer that lasts as
     * long as the page does, and otherwise asks for the passkey first.
     */
    async function riderDecidePage(
      view: PageCall,
      session: Session,
      id: string,
      search: string,
      report: number | null | undefined,
    ): Promise<Response> {
      if (report === undefined || search !== reportQuery(report)) return noSuchReport(id);
      const answered = session.record.passkeyAnsweredAt ?? 0;
      if (seconds() - answered > READ_CHECK_SECONDS - RIDER_PAGE_SECONDS) {
        throw new PasskeyNeededError();
      }
      const answer = await view.seam.riders('POST', RIDER_DECIDE_DATA_ROUTE, view.client, {
        caller: view.caller,
        outside: false,
        body: { id, reportId: report },
      });
      if (answer.status === 409) throw new PasskeyNeededError();
      if (answer.status === 410) {
        const { gone } = (await answer.json()) as { readonly gone: 'unknown' | 'no_report' };
        return gone === 'unknown' ? noSuchAccount() : noSuchReport(id);
      }
      if (answer.status !== 200) return riderNotRead(session);
      const { rider, moderator } = (await answer.json()) as {
        readonly rider: RiderToDecide;
        readonly moderator: boolean;
      };
      const shell = await shellOf('/admin/riders', session);
      const closing = closingOf(session, id, `${riderPath(id)}/suspend${reportQuery(report)}`);
      return adminResponse(
        shellPage(
          shell,
          rider.state === 'suspended' ? LIFT_HEADING : SUSPEND_HEADING,
          decideBody({ csrf: shell.csrf, rider, who: whose(view, id, moderator), closing }),
          true,
        ),
        200,
        { ...HTML, refresh: `${String(closing.closes)};url=${closing.closed}` },
      );
    }

    const noSuchReport = (id: string): Response =>
      plainAnswer(
        {
          title: 'No such report',
          heading: 'There is no such open report',
          text: '<p>The report is closed already, or is not about this rider. Nothing was changed.</p>',
          next: ATHLETE_ID.test(id) ? { path: riderPath(id), label: BACK_TO_RIDER } : GO_TO_RIDERS,
        },
        404,
      );

    /** Where a refused form about the rider `id` leads back to. */
    const backToRider = (id: string): { readonly path: string; readonly what: string } =>
      ATHLETE_ID.test(id)
        ? { path: riderPath(id), what: 'that rider’s page' }
        : { path: '/admin/riders', what: 'Riders' };

    /**
     * What one rider's page is answered with after a change was sent from it:
     * the page again, with what came of the change at its top. ⚠️ The change
     * is decided by then, so a page that cannot be shown says that and no
     * more, never that nothing was changed; the passkey check it may need is
     * in its place, and leads back to the rider.
     */
    async function afterChange(
      view: PageCall,
      session: Session,
      id: string,
      notice: AfterChange,
      status: number,
    ): Promise<Response> {
      let asks = false;
      let gone = false;
      try {
        const drawn = await riderPage(view, session, id, { list: null, before: null }, notice);
        if (drawn.status === 200) {
          return new Response(drawn.body, { status, headers: drawn.headers });
        }
        // Erased since: that is why nothing was changed, and no link leads to its page.
        gone = drawn.status === 404;
        if (gone && !notice.ok) return drawn;
      } catch (error) {
        asks = error instanceof PasskeyNeededError;
        if (!asks) view.seam.failed(error);
      }
      if (asks) {
        await store
          .noteAdminReadPage(session.record.tokenSha256, RIDER_PAGE, id)
          .catch(() => undefined);
      }
      return saying(
        session,
        RIDER_HEADING,
        (csrf) =>
          `${outcomeHtml(notice.ok, notice.text(null))}${asks ? readCheckBody(csrf, false) : `<p class="reach"><a href="${gone ? GO_TO_RIDERS.path : riderPath(id)}">${gone ? GO_TO_RIDERS.label : BACK_TO_RIDER}</a></p>`}`,
        status,
        asks,
      );
    }

    /**
     * An account suspended, or that lifted (#5119, ADR 0130 D-6): through
     * {@link gatedChange}, then ONE call of the moderation route the app uses,
     * whose statement of reasons, notice to the rider and two log entries are
     * its own.
     */
    async function riderDecided(
      view: PageCall,
      session: Session,
      form: URLSearchParams,
      owner: Owner,
      id: string,
      change: 'suspend' | 'unsuspend',
    ): Promise<Response> {
      const action = `rider_${change}` as const;
      const gated = await gatedChange(
        session,
        form,
        owner,
        action,
        backToRider(id),
        (fields) =>
          ATHLETE_ID.test(id) &&
          fields.athleteId === id &&
          suspensionProblem(action, fields, options.now()) === null,
      );
      if (gated instanceof Response) return gated;
      const { fields } = gated;
      const reportId = reportNamed(fields.reportId) ?? null;
      let came: 'done' | 'refused' | 'unsure';
      try {
        const { status } = await view.seam.dispatch(
          'POST',
          `/v1/moderation/athletes/${id}/${change}`,
          view.caller,
          view.client,
          {
            reason: fields.reason,
            ...(reportId === null ? {} : { reportId }),
            ...(change === 'suspend' ? { statement: statementOf(fields) } : {}),
          },
        );
        came = status === 200 ? 'done' : status >= 500 ? 'unsure' : 'refused';
      } catch (error) {
        // It may have failed after the change: the page for an error would say that nothing was changed.
        view.seam.failed(error);
        came = 'unsure';
      }
      return afterChange(
        view,
        session,
        id,
        {
          ok: came === 'done',
          text: (after) => decisionText(change, came, reportId, after),
        },
        { done: 200, refused: 409, unsure: 503 }[came],
      );
    }

    /** One account's sessions ended, or one device of it revoked (#5119): the riders' own two routes. */
    async function riderChanged(
      view: PageCall,
      session: Session,
      form: URLSearchParams,
      owner: Owner,
      id: string,
      change: 'sessions' | 'device',
    ): Promise<Response> {
      const gated = await gatedChange(
        session,
        form,
        owner,
        change === 'sessions' ? 'rider_end_sessions' : 'rider_revoke_device',
        backToRider(id),
        (fields) => fields.athleteId === id && isChangeReason(fields.why),
      );
      if (gated instanceof Response) return gated;
      const { why, deviceKey } = gated.fields;
      const answer = await view.seam.riders(
        'POST',
        change === 'sessions' ? RIDER_SESSIONS_DATA_ROUTE : RIDER_REVOKE_DATA_ROUTE,
        view.client,
        { caller: view.caller, outside: false, body: { id, why, deviceKey } },
      );
      if (answer.status === 410) return noSuchAccount();
      if (answer.status !== 200 && answer.status !== 409) return riderNotRead(session);
      const outcome = (await answer.json()) as
        { readonly ended: number } | { readonly refused: 'own' | 'last_device' | 'no_device' };
      const refused = 'refused' in outcome;
      const text = (after: RiderAfter | null): string =>
        changeText(change, refused ? outcome.refused : outcome, after);
      return afterChange(view, session, id, { ok: !refused, text }, answer.status);
    }

    /**
     * Where one rider's page goes when it closes by itself (ADR 0132 D-7): it
     * reads nothing and says nobody's name, and leads back to the page by the
     * id in its own address. It does not restart the idle clock
     * ({@link AdminRoute.byItself}): nobody pressed anything. ⚠️ Whoever is at
     * the screen now may not be who was: before the page is drawn, the session's
     * passkey is made to answer again for every page that names a rider.
     */
    async function riderClosed(session: Session, id: string): Promise<Response> {
      await store.forgetAdminPasskeyAnswer(session.record.tokenSha256);
      const shell = await shellOf('/admin/riders', session);
      return adminResponse(shellPage(shell, RIDER_CLOSED_HEADING, riderClosedBody(id)), 200, HTML);
    }

    /** *Show* (#5119): through {@link gatedChange}, for the rider whose page the form is on and no other. */
    async function riderEmailShown(
      view: PageCall,
      session: Session,
      form: URLSearchParams,
      owner: Owner,
      id: string,
    ): Promise<Response> {
      const gated = await gatedChange(
        session,
        form,
        owner,
        'rider_email',
        backToRider(id),
        (fields) => fields.athleteId === id,
      );
      return gated instanceof Response ? gated : riderPage(view, session, id, 'email');
    }

    /**
     * Riders (#5119, ADR 0130 D-7): one page of the list, read through the
     * riders' own seam, which writes its entry before it reads a rider. The
     * title is the page's name alone, whatever was searched for.
     */
    async function ridersPage(
      view: PageCall,
      session: Session,
      query: RidersQuery | undefined,
    ): Promise<Response> {
      if (query === undefined) return noSuchList();
      const answer = await view.seam.riders('POST', RIDERS_DATA_ROUTE, view.client, {
        caller: view.caller,
        outside: view.outside === true,
        body: { ...query },
      });
      if (answer.status === 400) return noSuchList();
      if (answer.status === 404) await askIfNeeded(session);
      const shell = await shellOf('/admin/riders', session);
      const shown: RidersView['shown'] =
        answer.status === 200
          ? { kind: 'page', ...((await answer.json()) as RidersPage & { readonly readAt: number }) }
          : { kind: answer.status === 410 ? 'gone' : 'unreadable' };
      return adminResponse(
        shellPage(shell, 'Riders', ridersBody({ csrf: shell.csrf, query, shown })),
        shown.kind === 'page' ? 200 : shown.kind === 'gone' ? 410 : 503,
        HTML,
      );
    }

    /** Sign-ins (#5122, ADR 0130 D-7): one page of them, through the riders' own seam, as {@link ridersPage} is. */
    async function signInsPage(
      view: PageCall,
      shell: ShellView,
      session: Session,
      address: URLSearchParams,
    ): Promise<Response> {
      const query = signInsAsked(address);
      if (query === undefined) {
        return plainAnswer(
          {
            title: 'Not a list of sign-ins',
            heading: 'There is no such list',
            text: '<p>This address does not ask for a list this page can show. A day is written like 2026-12-31, and a country is two letters.</p>',
            next: { path: '/admin/sign-ins', label: 'Go to Sign-ins' },
          },
          400,
        );
      }
      return readAndDrawn<Omit<SignInsShown, 'kind'>>(
        view,
        session,
        SIGN_INS_DATA_ROUTE,
        { ...query },
        (shown) => shellPage(shell, 'Sign-ins', signInsBody({ query, shown })),
      );
    }

    /**
     * The Audit log (#5123, ADR 0130 D-7): one page of both logs, read through
     * the riders' own seam. A search is the answer to its form, because its
     * words may not be in an address; with no words the form leads to one.
     */
    async function auditPage(
      view: PageCall,
      session: Session,
      asked: AuditAsked | undefined,
      form = false,
    ): Promise<Response> {
      if (asked === undefined || auditQueryOf(asked) === undefined) {
        return plainAnswer(
          {
            title: 'Not a list of entries',
            heading: 'There is no such list',
            text: '<p>This address or form does not ask for a list this page can show.</p>',
            next: { path: '/admin/audit', label: 'Go to the audit log' },
          },
          400,
        );
      }
      if (form && asked.words === null) return seeOther(auditPath(asked));
      const shell = await shellOf('/admin/audit', session);
      const { csrf } = shell;
      const owner = view.caller.athleteId;
      return readAndDrawn<AuditPage & { readonly readAt: number }>(
        view,
        session,
        AUDIT_DATA_ROUTE,
        { ...asked },
        (shown) => shellPage(shell, AUDIT_HEADING, auditBody({ csrf, owner, asked, shown })),
      );
    }

    /**
     * A page read through the riders' own seam, and drawn. A read that throws
     * changed nothing, its own entry included, and the page says so. Once the
     * entry is written it does not, whatever fails after it.
     */
    async function readAndDrawn<Page extends object>(
      view: PageCall,
      session: Session,
      route: string,
      body: RiderCall['body'],
      draw: (
        shown: ({ readonly kind: 'page' } & Page) | { readonly kind: 'unreadable' | 'not-shown' },
      ) => string,
    ): Promise<Response> {
      const without = (kind: 'unreadable' | 'not-shown'): Response =>
        adminResponse(draw({ kind }), 503, HTML);
      let answer: Response;
      try {
        answer = await view.seam.riders('POST', route, view.client, {
          caller: view.caller,
          outside: view.outside === true,
          body,
        });
      } catch (error) {
        const isAfter = error instanceof AfterEntryError;
        view.seam.failed(isAfter ? error.cause : error);
        return without(isAfter ? 'not-shown' : 'unreadable');
      }
      if (answer.status === 404) await askIfNeeded(session);
      if (answer.status !== 200) return without('unreadable');
      try {
        const page = (await answer.json()) as Page;
        return adminResponse(draw({ kind: 'page', ...page }), 200, HTML);
      } catch (error) {
        view.seam.failed(error);
        return without('not-shown');
      }
    }

    /** The shell's view of this session, for the page at `path`. */
    async function shellOf(path: string, session: Session): Promise<ShellView> {
      return {
        name: options.name,
        path,
        strength: session.record.strength,
        listener: session.record.listener,
        riderPages: options.riderPages,
        csrf: await csrfOf(session.token),
      };
    }

    /** The owner as the seam calls a route for them, in this session. */
    const callerOf = (owner: Owner, session: Session): Caller => ({
      athleteId: owner.athleteId,
      deviceKey: owner.ownerKey,
      tokenSha256: session.record.tokenSha256,
      standing: owner.standing,
    });

    async function signedInPage(
      path: string,
      url: URL,
      owner: Owner,
      session: Session,
      client: ClientInfo,
      seam: AdminSeam,
      outside: boolean,
    ): Promise<Response> {
      if (path === '/admin/passkeys') return passkeysPage(owner, session);
      const shell = await shellOf(path, session);
      const view = { caller: callerOf(owner, session), client, seam, outside };
      if (path === '/admin/riders') return ridersPage(view, session, listAsked(url.searchParams));
      if (path === '/admin/audit') return auditPage(view, session, auditAsked(url.searchParams));
      if (path === '/admin/sign-ins') return signInsPage(view, shell, session, url.searchParams);
      if (path === '/admin/status')
        return adminResponse(await statusPage(view, shell, `${place.origin}/admin`), 200, HTML);
      if (path === '/admin/problems') {
        // #2651: `GET /v1/operate/logs`, read as the owner on every load; read-only.
        const problems = problemsOf(
          await read(view.seam, '/v1/operate/logs', view.caller, view.client),
        );
        let body: string;
        try {
          body = problemsBody({ problems });
        } catch {
          body = problemsBody({ problems: undefined });
        }
        return adminResponse(shellPage(shell, 'Recent problems', body), 200, HTML);
      }
      if (path === '/admin/keys') {
        return adminResponse(
          await keysPage(shell, session.record.strength, listener === 'loopback', () => null),
          200,
          HTML,
        );
      }
      if (path === '/admin/rooms') {
        return adminResponse(
          await roomsPage(view, shell, session.record.strength, () => null, listing(view)),
          200,
          HTML,
        );
      }
      if (path === '/admin/backups') {
        return adminResponse(
          await backupsPage(
            view,
            shell,
            session.record.strength,
            () => null,
            url.searchParams.get('all') === '1',
          ),
          200,
          HTML,
        );
      }
      if (path === '/admin/accounts') {
        return adminResponse(
          await accountsPage(
            view,
            shell,
            session.record.strength,
            pageAsked(url.searchParams),
            () => null,
            listing(view),
          ),
          200,
          HTML,
        );
      }
      if (path === '/admin/analysis') {
        return adminResponse(
          await analysisPage(view, shell, session.record.strength, () => null),
          200,
          HTML,
        );
      }
      if (path === '/admin/log') {
        return adminResponse(await logPage(view, shell, url.searchParams.get('cursor')), 200, HTML);
      }
      // A page in the route table with no renderer here is a defect, not a page.
      throw new Error('an admin page with no renderer');
    }

    async function signIn(
      request: Request,
      body: Uint8Array | null,
      owner: Owner,
      client: ClientInfo,
    ): Promise<Response> {
      if (!fromOurPage(request)) {
        refuse('origin');
        return refusedForm();
      }
      if (!addressListed(client)) {
        refuse('address');
        return notListed();
      }
      // Counted before any code is looked at, so a flood never reaches the store.
      if (!attemptAllowed(client)) {
        refuse('rate_limited');
        return tooMany();
      }
      const codeSha256 = await adminCodeSha256(formOf(body).get('code') ?? '');
      const at = seconds();
      const token = randomToken(32);
      const opened =
        codeSha256 === undefined
          ? 'refused'
          : await store.openAdminSessionWithCode({
              codeSha256,
              source,
              idleSeconds: ADMIN_IDLE_SECONDS,
              session: await newSession(owner, token, 'code', at),
            });
      if (opened === 'refused') {
        refuse('code');
        return signInAnswer('code-refused', 400);
      }
      return signedIn(request, token);
    }

    async function newSession(
      owner: Owner,
      token: string,
      strength: AdminSessionRecord['strength'],
      at: number,
    ): Promise<AdminSessionRecord> {
      return {
        tokenSha256: await sha256Hex(token),
        athleteId: owner.athleteId,
        ownerKey: owner.ownerKey,
        listener,
        strength,
        csrfSha256: await sha256Hex(await csrfOf(token)),
        createdAt: at,
        lastSeenAt: at,
        expiresAt: at + ADMIN_LIFETIME_SECONDS,
        // The sign-in is an answer in this session: the first one (ADR 0130 D-6).
        passkeyAnsweredAt: strength === 'passkey' ? at : null,
      };
    }

    /** The browser sent to the landing page with its new cookie; a session it held before is ended. */
    async function signedIn(request: Request, token: string): Promise<Response> {
      // A session this browser held before is never carried on (no fixation).
      const before = await presented(request);
      if (before !== undefined) await store.endAdminSession(before.sha);
      return seeOther(ADMIN_LANDING, { 'set-cookie': cookieFor(token) });
    }

    /** A new challenge: what the browser signs, and the SHA-256 the store keeps. */
    async function newChallenge(): Promise<{ readonly challenge: string; readonly sha: string }> {
      const challenge = randomToken(32);
      return { challenge, sha: await sha256Hex(challenge) };
    }

    /**
     * Whether `passkey` may make an assertion here: enrolled for this RP ID by
     * the owner key that is the owner now, and for a change, confirmed.
     */
    function usableHere(passkey: AdminPasskeyRecord, owner: Owner, forChange: boolean): boolean {
      return (
        passkey.rpId === relyingParty().rpId &&
        passkey.ownerKey === owner.ownerKey &&
        (!forChange || passkey.confirmedAt !== null)
      );
    }

    /** The passkeys an assertion may be made with here. */
    async function usable(
      owner: Owner,
      forChange: boolean,
    ): Promise<readonly AdminPasskeyRecord[]> {
      return (await store.listAdminPasskeys()).filter((passkey) =>
        usableHere(passkey, owner, forChange),
      );
    }

    async function passkeySignInOptions(
      request: Request,
      owner: Owner,
      client: ClientInfo,
    ): Promise<Response> {
      if (!fromOurPage(request)) {
        refuse('origin');
        return jsonAnswer({ error: 'refused' }, 403);
      }
      if (!addressListed(client)) {
        refuse('address');
        return jsonAnswer({ error: 'address' }, 403);
      }
      if (!attemptAllowed(client)) {
        refuse('rate_limited');
        return jsonAnswer({ error: 'rate_limited' }, 429);
      }
      const at = seconds();
      const { challenge, sha } = await newChallenge();
      await store.issueAdminChallenge(
        {
          challengeSha256: sha,
          purpose: 'sign_in',
          sessionSha256: null,
          action: null,
          fieldsSha256: null,
          userHandle: null,
          expiresAt: at + ADMIN_CHALLENGE_SECONDS,
        },
        at,
      );
      return jsonAnswer(
        {
          challenge,
          rpId: relyingParty().rpId,
          allowCredentials: (await usable(owner, false)).map((passkey) => passkey.credentialId),
          timeout: ADMIN_CHALLENGE_SECONDS * 1000,
        },
        200,
      );
    }

    /**
     * An assertion verified against the passkey it names, for `challenge`
     * (base64url) — or the refusal's kind. Every check is the verifier's; this
     * finds the passkey, here, at this RP ID.
     */
    async function verified(
      assertion: { readonly credentialId: string; readonly response: AssertionResponse },
      challenge: string,
      owner: Owner,
      forChange: boolean,
    ): Promise<
      { readonly passkey: AdminPasskeyRecord; readonly signCount: number } | AdminRefusal
    > {
      const party = relyingParty();
      const passkey = await store.findAdminPasskeyByCredential(assertion.credentialId);
      if (passkey === undefined || !usableHere(passkey, owner, false)) return 'passkey';
      // ADR 0069 Q-C: a tunnel passkey changes nothing until the host confirmed it.
      if (forChange && !usableHere(passkey, owner, true)) return 'step_up';
      try {
        const { signCount } = await verifyAssertion(assertion.response, passkey, {
          ...party,
          challenge,
        });
        return { passkey, signCount };
      } catch (error) {
        if (error instanceof WebAuthnRefused)
          return error.reason === 'counter' ? 'counter' : 'passkey';
        throw error;
      }
    }

    /** The challenge a response names, or `undefined` when it names none. */
    function namedChallenge(clientDataJSON: Uint8Array): string | undefined {
      try {
        return challengeOf(clientDataJSON);
      } catch (error) {
        if (error instanceof WebAuthnRefused) return undefined;
        throw error;
      }
    }

    async function passkeySignIn(
      request: Request,
      body: Uint8Array | null,
      owner: Owner,
      client: ClientInfo,
    ): Promise<Response> {
      if (!fromOurPage(request)) {
        refuse('origin');
        return refusedForm();
      }
      if (!addressListed(client)) {
        refuse('address');
        return notListed();
      }
      if (!attemptAllowed(client)) {
        refuse('rate_limited');
        return tooMany();
      }
      const at = seconds();
      const assertion = assertionFrom(formOf(body));
      const challenge =
        assertion === undefined ? undefined : namedChallenge(assertion.response.clientDataJSON);
      // Taken, once, whatever the rest of the answer is (past the session and label checks).
      const issued =
        challenge === undefined
          ? undefined
          : await store.takeAdminChallenge(
              'sign_in',
              { challengeSha256: await sha256Hex(challenge) },
              at,
            );
      if (assertion === undefined || challenge === undefined || issued === undefined) {
        refuse('passkey');
        return signInAnswer('passkey-refused', 400);
      }
      const proved = await verified(assertion, challenge, owner, false);
      if (typeof proved === 'string') {
        refuse(proved);
        return signInAnswer('passkey-refused', 400);
      }
      const token = randomToken(32);
      const opened = await store.openAdminSessionWithPasskey({
        passkeyId: proved.passkey.id,
        signCountWas: proved.passkey.signCount,
        signCount: proved.signCount,
        source,
        idleSeconds: ADMIN_IDLE_SECONDS,
        session: await newSession(owner, token, 'passkey', at),
      });
      if (opened === 'refused') {
        refuse('counter');
        return signInAnswer('passkey-refused', 400);
      }
      return signedIn(request, token);
    }

    async function signOut(session: Session): Promise<Response> {
      await store.endAdminSession(session.record.tokenSha256);
      // No page about a rider stays in the browser after it (ADR 0130 D-2).
      return seeOther('/admin/sign-in', {
        'set-cookie': CLEARED_COOKIE,
        'clear-site-data': '"cache"',
      });
    }

    async function passkeysPage(owner: Owner, session: Session): Promise<Response> {
      const { rpId } = relyingParty();
      const served = await servedRpIds();
      const passkeys = (await store.listAdminPasskeys()).map((passkey): PasskeyView => ({
        id: passkey.id,
        label: passkey.label,
        enrolledAt: passkey.enrolledAt,
        lastUsedAt: passkey.lastUsedAt,
        rpId: passkey.rpId,
        standing:
          passkey.ownerKey !== owner.ownerKey
            ? 'other-owner'
            : passkey.rpId !== rpId
              ? served.includes(passkey.rpId)
                ? 'other-listener'
                : 'other-host'
              : passkey.confirmedAt === null
                ? 'unconfirmed'
                : 'confirmed',
      }));
      const shell = await shellOf('/admin/passkeys', session);
      const body = passkeysBody({
        passkeys,
        rpId,
        strength: session.record.strength,
        csrf: shell.csrf,
        max: MAX_ADMIN_PASSKEYS,
        labelLimit: PASSKEY_LABEL_LIMIT,
      });
      return adminResponse(shellPage(shell, 'Passkeys', body, true), 200, HTML);
    }

    async function enrolOptions(session: Session): Promise<Response> {
      if (session.record.strength !== 'code') {
        refuse('enrol');
        return jsonAnswer({ error: 'not_a_code_session' }, 403);
      }
      const held = await store.listAdminPasskeys();
      if (held.length >= MAX_ADMIN_PASSKEYS) return jsonAnswer({ error: 'full' }, 409);
      const at = seconds();
      const { challenge, sha } = await newChallenge();
      // One random handle for the instance's owner, never an athlete id (ADR 0069 D-1).
      const userHandle = held[0]?.userHandle ?? randomToken(16);
      await store.issueAdminChallenge(
        {
          challengeSha256: sha,
          purpose: 'enrol',
          sessionSha256: session.record.tokenSha256,
          action: null,
          fieldsSha256: null,
          userHandle,
          expiresAt: at + ADMIN_CHALLENGE_SECONDS,
        },
        at,
      );
      const { rpId } = relyingParty();
      return jsonAnswer(
        {
          challenge,
          rpId,
          rpName: title,
          userHandle,
          algorithms: [COSE_ALGORITHMS.ed25519, COSE_ALGORITHMS.es256],
          excludeCredentials: held
            .filter((passkey) => passkey.rpId === rpId)
            .map((passkey) => passkey.credentialId),
          timeout: ADMIN_CHALLENGE_SECONDS * 1000,
        },
        200,
      );
    }

    async function enrol(session: Session, form: URLSearchParams, owner: Owner): Promise<Response> {
      if (session.record.strength !== 'code') {
        refuse('enrol');
        return nothingChanged(403, 'A passkey is added from a one-time code’s session.');
      }
      const label = labelFrom(form);
      if (label === undefined) {
        return nothingChanged(400, 'A passkey’s name is 1 to 60 characters.');
      }
      const at = seconds();
      // Taken, once, whatever the rest of the answer is (past the session and label checks).
      const issued = await store.takeAdminChallenge(
        'enrol',
        { sessionSha256: session.record.tokenSha256 },
        at,
      );
      const clientDataJSON = fromBase64Url(single(form, 'clientDataJSON') ?? '');
      const attestationObject = fromBase64Url(single(form, 'attestationObject') ?? '');
      const challenge = clientDataJSON === undefined ? undefined : namedChallenge(clientDataJSON);
      if (
        issued === undefined ||
        issued.userHandle === null ||
        clientDataJSON === undefined ||
        attestationObject === undefined ||
        challenge === undefined ||
        (await sha256Hex(challenge)) !== issued.challengeSha256
      ) {
        refuse('enrol');
        return nothingChanged(
          400,
          'The passkey was not added: the browser’s answer was not accepted.',
        );
      }
      let registration: Awaited<ReturnType<typeof verifyRegistration>>;
      try {
        registration = await verifyRegistration(
          { clientDataJSON, attestationObject },
          { ...relyingParty(), challenge },
        );
      } catch (error) {
        if (!(error instanceof WebAuthnRefused)) throw error;
        refuse('enrol');
        return nothingChanged(
          400,
          'The passkey was not added: the browser’s answer was not accepted.',
        );
      }
      const userHandle = issued.userHandle;
      const { value } = await store.recordOperatorAction(
        {
          actor: { source, athleteId: owner.athleteId },
          action: 'admin_passkey_enrolled',
          at,
        },
        async (inside): Promise<OperatorChange<'enrolled' | 'refused'>> => {
          const held = await inside.listAdminPasskeys();
          const live = await inside.findAdminSession(session.record.tokenSha256);
          if (
            held.length >= MAX_ADMIN_PASSKEYS ||
            held.some((passkey) => passkey.credentialId === registration.credentialId) ||
            live === undefined
          ) {
            return { outcome: 'refused', detail: null, value: 'refused' };
          }
          await inside.addAdminPasskey({
            id: randomHex(8),
            credentialId: registration.credentialId,
            rpId: relyingParty().rpId,
            algorithm: registration.algorithm,
            publicKey: registration.publicKey,
            signCount: registration.signCount,
            userHandle,
            ownerKey: owner.ownerKey,
            label,
            listener,
            enrolledAt: at,
            lastUsedAt: null,
            // ADR 0069 Q-C: through the tunnel, unconfirmed until the host confirms it.
            confirmedAt: null,
          });
          // A code session enrols once, and ends (ADR 0069 D-1).
          await inside.endAdminSession(session.record.tokenSha256);
          return { outcome: 'done', detail: registration.algorithm, value: 'enrolled' };
        },
      );
      if (value === 'refused') {
        return nothingChanged(
          409,
          'The passkey was not added: it is held already, or there are ten.',
        );
      }
      return seeOther('/admin/sign-in?enrolled', { 'set-cookie': CLEARED_COOKIE });
    }

    async function stepUpOptions(
      session: Session,
      form: URLSearchParams,
      owner: Owner,
    ): Promise<Response> {
      // A code session changes nothing (ADR 0069 Q-A), so it is issued no step-up.
      if (session.record.strength !== 'passkey') {
        refuse('step_up');
        return jsonAnswer({ error: 'not_a_passkey_session' }, 403);
      }
      if (!stepUps.allow(session.record.tokenSha256)) {
        refuse('step_up_rate_limited');
        return jsonAnswer({ error: 'rate_limited' }, 429);
      }
      const action = single(form, 'action');
      const fields =
        action === undefined || !isAdminChange(action)
          ? undefined
          : boundFields(ADMIN_CHANGES[action].fields, form);
      if (action === undefined || fields === undefined) {
        refuse('step_up');
        return jsonAnswer({ error: 'not_a_change' }, 400);
      }
      if (action === 'rider_suspend' || action === 'rider_unsuspend') {
        // Said here, where the text is still in the form, and nothing of it has been sent to be kept.
        const problem = fresh(session)
          ? suspensionProblem(action, fields, options.now())
          : START_AGAIN_FIRST_TEXT;
        if (problem !== null) return jsonAnswer({ say: problem }, 422);
      }
      const at = seconds();
      const { challenge, sha } = await newChallenge();
      await store.issueAdminChallenge(
        {
          challengeSha256: sha,
          purpose: 'step_up',
          sessionSha256: session.record.tokenSha256,
          action,
          fieldsSha256: await bindingOf(action, fields),
          userHandle: null,
          expiresAt: at + ADMIN_CHALLENGE_SECONDS,
        },
        at,
      );
      return jsonAnswer(
        {
          challenge,
          rpId: relyingParty().rpId,
          allowCredentials: (await usable(owner, true)).map((passkey) => passkey.credentialId),
          timeout: ADMIN_CHALLENGE_SECONDS * 1000,
        },
        200,
      );
    }

    /**
     * The step-up a change's `POST` carries, verified (ADR 0069 D-4): the
     * session's pending challenge TAKEN — so it answers once, whatever the
     * outcome — and held to this action and these fields, then the assertion
     * verified by a confirmed passkey here. Answers the passkey and its new
     * counter, or `undefined` with the refusal counted.
     */
    async function steppedUp(
      owner: Owner,
      session: Session,
      action: AdminChange,
      fields: Readonly<Record<string, string>>,
      form: URLSearchParams,
    ): Promise<{ readonly passkey: AdminPasskeyRecord; readonly signCount: number } | undefined> {
      const pending = await store.takeAdminChallenge(
        'step_up',
        { sessionSha256: session.record.tokenSha256 },
        seconds(),
      );
      const assertion = assertionFrom(form);
      const challenge =
        assertion === undefined ? undefined : namedChallenge(assertion.response.clientDataJSON);
      if (
        pending === undefined ||
        assertion === undefined ||
        challenge === undefined ||
        (await sha256Hex(challenge)) !== pending.challengeSha256 ||
        pending.action !== action ||
        pending.fieldsSha256 !== (await bindingOf(action, fields))
      ) {
        refuse('step_up');
        return undefined;
      }
      const proved = await verified(assertion, challenge, owner, true);
      if (typeof proved === 'string') {
        refuse(proved === 'counter' ? 'step_up_counter' : 'step_up');
        return undefined;
      }
      return proved;
    }

    /** Whether a form is a read check's answer and nothing more: it names no page and no address. */
    const readCheckFields = (form: URLSearchParams, expected: readonly string[]): boolean => {
      const names = [...form.keys()];
      return names.length === expected.length && expected.every((name) => names.includes(name));
    };

    /**
     * A read check's challenge (#5122, ADR 0130 D-6): bound to the one action
     * `read` and to this session, and answerable by the passkey that opened
     * it alone. A purpose of its own, so neither it nor a change's is ever
     * taken for the other.
     */
    async function readCheckOptions(
      session: Session,
      form: URLSearchParams,
      search: string,
    ): Promise<Response> {
      const { passkey } = session.record;
      if (!confirmed(session) || passkey === null) {
        refuse('read_check');
        return jsonAnswer({ error: 'not_confirmed' }, 403);
      }
      if (search !== '' || !readCheckFields(form, ['csrf'])) {
        refuse('read_check');
        return jsonAnswer({ error: 'refused' }, 400);
      }
      if (!stepUps.allow(session.record.tokenSha256)) {
        refuse('read_check');
        return adminResponse(JSON.stringify({ error: 'rate_limited' }), 429, {
          'content-type': 'application/json',
          'retry-after': '60',
        });
      }
      const at = seconds();
      const { challenge, sha } = await newChallenge();
      await store.issueAdminChallenge(
        {
          challengeSha256: sha,
          purpose: 'read',
          sessionSha256: session.record.tokenSha256,
          action: 'read',
          fieldsSha256: null,
          userHandle: null,
          expiresAt: at + ADMIN_CHALLENGE_SECONDS,
        },
        at,
      );
      return jsonAnswer(
        {
          challenge,
          rpId: relyingParty().rpId,
          allowCredentials: [passkey.credentialId],
          timeout: ADMIN_CHALLENGE_SECONDS * 1000,
        },
        200,
      );
    }

    /**
     * A read check answered (#5122, ADR 0130 D-6). Right, and the session's
     * time is set and the owner goes back to the page that asked, as THIS
     * server noted it and as the route table still has it; with nothing
     * noted, to Status. The request names no page, and one that does is
     * refused.
     */
    async function readCheck(
      session: Session,
      form: URLSearchParams,
      owner: Owner,
      search: string,
    ): Promise<Response> {
      const refusal = (status: number): Promise<Response> => {
        refuse('read_check');
        return saying(session, READ_CHECK_HEADING, readCheckRefusedBody, status, true);
      };
      const at = seconds();
      const answers = [
        'csrf',
        'credential',
        'clientDataJSON',
        'authenticatorData',
        'signature',
      ] as const;
      const assertion =
        search === '' && readCheckFields(form, answers) ? assertionFrom(form) : undefined;
      const challenge =
        assertion === undefined ? undefined : namedChallenge(assertion.response.clientDataJSON);
      // Taken, once, whatever the rest of the answer is. ⚠️ By the challenge it answers: an older
      // tab's answer, whose challenge a newer one replaced, leaves the newer tab's alone.
      const issued =
        challenge === undefined
          ? undefined
          : await store.takeAdminChallenge(
              'read',
              {
                sessionSha256: session.record.tokenSha256,
                challengeSha256: await sha256Hex(challenge),
              },
              at,
            );
      if (!confirmed(session)) {
        refuse('read_check');
        return saying(session, NEEDS_PASSKEY_HEADING, () => needsPasskeyBody(), 403);
      }
      if (
        issued === undefined ||
        assertion === undefined ||
        challenge === undefined ||
        assertion.credentialId !== session.record.passkey?.credentialId
      ) {
        return refusal(400);
      }
      const proved = await verified(assertion, challenge, owner, true);
      if (typeof proved === 'string') {
        if (proved !== 'counter') return refusal(400);
        refuse('read_check_counter');
        return saying(session, READ_CHECK_HEADING, readCheckRefusedBody, 400, true);
      }
      const recorded = await store.recordAdminReadCheck({
        tokenSha256: session.record.tokenSha256,
        passkeyId: proved.passkey.id,
        signCountWas: proved.passkey.signCount,
        signCount: proved.signCount,
        at,
      });
      if (recorded === 'refused') return refusal(400);
      const [noted = '', query] = (recorded.page ?? '').split('?');
      const back = ADMIN_ROUTES.find(
        (row) =>
          row.path === noted &&
          row.kind === 'page' &&
          row.names === 'riders' &&
          isServed(row, here),
      );
      if (back?.path === '/admin/accounts') {
        return seeOther(accountsPath(pageAsked(new URLSearchParams(query))));
      }
      if (back?.path.includes('{id}') !== true) return seeOther(back?.path ?? ADMIN_LANDING);
      // The two pages whose address holds an id: the route's own path, with the id checked again.
      const { account } = recorded;
      return seeOther(
        account !== null && ATHLETE_ID.test(account)
          ? `${back.path.replace('{id}', account)}${reportQuery(reportNamed(new URLSearchParams(query).get('report')))}`
          : '/admin/riders',
      );
    }

    async function revoke(
      session: Session,
      form: URLSearchParams,
      owner: Owner,
      pathId: string,
    ): Promise<Response> {
      if (session.record.strength !== 'passkey') {
        refuse('step_up');
        return nothingChanged(
          403,
          'Revoking a passkey needs a passkey sign-in: a one-time code’s session changes nothing.',
        );
      }
      const fields = boundFields(ADMIN_CHANGES.passkey_revoke.fields, form);
      if (fields === undefined || fields.id !== pathId || !PASSKEY_ID.test(pathId)) {
        refuse('step_up');
        return nothingChanged(400, 'That form did not name one passkey.');
      }
      const stepped = await steppedUp(owner, session, 'passkey_revoke', fields, form);
      if (stepped === undefined) {
        return nothingChanged(
          403,
          'The passkey check did not pass: a change needs a fresh check by a confirmed passkey, made for this change.',
        );
      }
      const at = seconds();
      const { value } = await store.recordOperatorAction(
        {
          actor: { source, athleteId: owner.athleteId },
          action: 'admin_passkey_revoked',
          at,
        },
        async (inside): Promise<OperatorChange<boolean>> => {
          const used = await inside.recordAdminPasskeyUse(
            stepped.passkey.id,
            stepped.passkey.signCount,
            stepped.signCount,
            at,
          );
          if (!used) return { outcome: 'refused', detail: null, value: false };
          const removed = await inside.removeAdminPasskey(pathId);
          if (!removed.removed) return { outcome: 'refused', detail: null, value: false };
          return {
            outcome: 'done',
            detail: `sessions_ended=${String(Math.min(removed.sessionsEnded, 999_999_999))}`,
            value: true,
          };
        },
      );
      if (!value)
        return nothingChanged(409, 'There is no such passkey, or it was just used elsewhere.');
      // The passkey this session was opened with ends it.
      if ((await store.findAdminSession(session.record.tokenSha256)) === undefined) {
        return seeOther('/admin/sign-in', { 'set-cookie': CLEARED_COOKIE });
      }
      return seeOther('/admin/passkeys');
    }

    /**
     * One change of the AI backend page (#2648, ADR 0069 D-2, D-4): from this
     * origin's page, in a live PASSKEY session carrying its token, with a
     * fresh step-up for exactly this change and these fields — then ONE call
     * of the route, in-process as the owner, whose own checks and operator
     * log entry (in its own transaction, under this listener's source) are
     * the change's. The answer is the page drawn again from the routes'
     * reads AFTER the call, never from the form.
     */
    async function analysisChange(
      session: Session,
      form: URLSearchParams,
      owner: Owner,
      client: ClientInfo,
      seam: AdminSeam,
      action: AnalysisAction,
    ): Promise<Response> {
      const back = { path: '/admin/analysis', what: 'the AI backend' };
      if (session.record.strength !== 'passkey') {
        refuse('step_up');
        return nothingChanged(
          403,
          'A change needs a passkey sign-in: a one-time code’s session changes nothing.',
          back,
        );
      }
      const fields = boundFields(ADMIN_CHANGES[action].fields, form);
      const call = fields === undefined ? undefined : analysisCall(action, fields);
      if (fields === undefined || call === undefined) {
        refuse('step_up');
        return nothingChanged(400, 'That form did not name one change.', back);
      }
      const stepped = await steppedUp(owner, session, action, fields, form);
      if (stepped === undefined) {
        return nothingChanged(
          403,
          'The passkey check did not pass: a change needs a fresh check by a confirmed passkey, made for this change.',
          back,
        );
      }
      // The counter moves before the change, so the same assertion cannot make a second.
      const at = seconds();
      if (
        !(await store.recordAdminPasskeyUse(
          stepped.passkey.id,
          stepped.passkey.signCount,
          stepped.signCount,
          at,
        ))
      ) {
        refuse('step_up_counter');
        return nothingChanged(409, 'That passkey was just used elsewhere. Try again.', back);
      }
      const caller = callerOf(owner, session);
      const answer = await seam.dispatch(call.method, call.path, caller, client, call.body);
      const done = answer.status === 200;
      const problem = done || action !== 'analysis_address' ? null : await problemOf(answer);
      const outcome = action === 'analysis_check' ? await outcomeOf(answer) : null;
      const shell = await shellOf('/admin/analysis', session);
      const page = await analysisPage(
        { caller, client, seam },
        shell,
        session.record.strength,
        (after): AnalysisNotice => {
          const holds =
            done &&
            after !== undefined &&
            (call.holds === undefined || analysisHolds(after, call.holds)) &&
            (call.readBack === undefined || call.readBack(after));
          switch (action) {
            case 'analysis_offer':
              return { about: 'offers', ok: holds };
            case 'analysis_check':
              return { about: 'check', model: fields.model ?? '', outcome };
            case 'analysis_model':
              return { about: 'model', ok: holds };
            case 'analysis_address':
              return { about: 'address', ok: holds, problem };
            case 'analysis_clear':
              return { about: 'return', ok: holds };
          }
        },
      );
      return adminResponse(page, done ? 200 : answer.status === 400 ? 400 : 409, HTML);
    }

    /**
     * The gate every change of a page after #2648 goes through (ADR 0069 D-2,
     * D-4): from this origin's page, in a live PASSKEY session carrying its
     * token, with exactly `action`'s fields — which `valid` checks — and a
     * fresh step-up for this change and these fields, whose passkey counter
     * moves BEFORE the change is made, so the same assertion cannot make a
     * second. Answers the session and the fields, or the answer that refuses,
     * having changed nothing.
     */
    async function gatedChange(
      session: Session,
      form: URLSearchParams,
      owner: Owner,
      action: AdminChange,
      back: { readonly path: string; readonly what: string },
      valid: (fields: Readonly<Record<string, string>>) => boolean,
    ): Promise<{ readonly fields: Readonly<Record<string, string>> } | Response> {
      if (session.record.strength !== 'passkey') {
        refuse('step_up');
        return nothingChanged(
          403,
          'A change needs a passkey sign-in: a one-time code’s session changes nothing.',
          back,
        );
      }
      const fields = boundFields(ADMIN_CHANGES[action].fields, form);
      const again = TYPED.has(action) ? ` ${TYPE_IT_AGAIN_TEXT}` : '';
      if (fields === undefined || !valid(fields)) {
        refuse('step_up');
        return nothingChanged(400, 'That form did not name one change.', back);
      }
      const stepped = await steppedUp(owner, session, action, fields, form);
      if (stepped === undefined) {
        return nothingChanged(
          403,
          `The passkey check did not pass: a change needs a fresh check by a confirmed passkey, made for this change.${again}`,
          back,
        );
      }
      if (
        !(await store.recordAdminPasskeyUse(
          stepped.passkey.id,
          stepped.passkey.signCount,
          stepped.signCount,
          seconds(),
        ))
      ) {
        refuse('step_up_counter');
        return nothingChanged(
          409,
          `That passkey was just used elsewhere. Try again.${again}`,
          back,
        );
      }
      return { fields };
    }

    /**
     * A registration approved or refused from the Accounts page (#2646, ADR
     * 0069 D-9): through {@link gatedChange}, then ONE call of the moderation
     * route, in-process as the owner — its moderator check, its reason rule
     * and its moderation log row, written with a `registration_decided`
     * operator log entry under this listener's source in one transaction.
     * The answer is the page drawn again from the routes' reads AFTER the
     * call: the decision is said to be made only when the rider has left the
     * queue read back. It is `page` of the queue again, the one the decision
     * was made on, where whoever waited behind the rider has moved up.
     */
    async function registrationChange(
      session: Session,
      form: URLSearchParams,
      owner: Owner,
      client: ClientInfo,
      seam: AdminSeam,
      decision: RegistrationDecision,
      page: number,
    ): Promise<Response> {
      const gated = await gatedChange(
        session,
        form,
        owner,
        `registration_${decision}`,
        { path: accountsPath(page), what: 'Accounts' },
        (fields) => ATHLETE_ID.test(fields.athleteId ?? ''),
      );
      if (gated instanceof Response) return gated;
      const { fields } = gated;
      const athleteId = fields.athleteId as string;
      const caller = callerOf(owner, session);
      const answer = await seam.dispatch(
        'POST',
        `${REGISTRATIONS_ROUTE}/${athleteId}/${decision}`,
        caller,
        client,
        { reason: fields.reason },
      );
      const done = answer.status === 200;
      const shell = await shellOf('/admin/accounts', session);
      const view = { caller, client, seam };
      const drawn = await accountsPage(
        view,
        shell,
        session.record.strength,
        page,
        (after): AccountsNotice => ({
          decision,
          ok:
            done &&
            after !== undefined &&
            !after.some((registration) => registration.athleteId === athleteId),
          problem: done ? null : answer.status === 400 ? 'reason' : 'not-waiting',
        }),
        listingAfterChange(view, session, accountsPath(page)),
      );
      return adminResponse(drawn, done ? 200 : answer.status === 400 ? 400 : 409, HTML);
    }

    /**
     * "Back up now" from the Backups page (#2647, ADR 0069 D-2): through
     * {@link gatedChange} on BOTH listeners — the owner's answer to Q-A, which
     * the issue's body predates — then ONE call of `POST /v1/operate/backups`
     * in-process as the owner, whose `too_many` rule and `backup_requested`
     * entry, under this listener's source, are the route's own. The answer is
     * the page drawn again from the route's read AFTER the call.
     */
    async function backupChange(
      session: Session,
      form: URLSearchParams,
      owner: Owner,
      client: ClientInfo,
      seam: AdminSeam,
    ): Promise<Response> {
      const gated = await gatedChange(
        session,
        form,
        owner,
        'backup_now',
        { path: '/admin/backups', what: 'Backups' },
        () => true,
      );
      if (gated instanceof Response) return gated;
      const caller = callerOf(owner, session);
      const answer = await seam.dispatch('POST', BACKUPS_ROUTE, caller, client, {});
      const asked = answer.status === 202;
      const sentence = asked || answer.status !== 429 ? null : await messageOf(answer);
      const shell = await shellOf('/admin/backups', session);
      const page = await backupsPage(
        { caller, client, seam },
        shell,
        session.record.strength,
        (after): BackupsNotice =>
          asked
            ? { kind: 'asked', ok: after !== undefined && after.pendingSince !== null }
            : sentence === null
              ? { kind: 'not-asked' }
              : { kind: 'refused', sentence },
      );
      return adminResponse(page, asked ? 200 : answer.status === 429 ? 429 : 409, HTML);
    }

    /**
     * End room from the Rooms page (#2649, ADR 0069 D-2): through
     * {@link gatedChange} — the room's id shape-checked before it is put in
     * the route's `{roomId}`, the reason one of the route's, and the typed
     * code bound to the step-up with them — then ONE call of `POST
     * /v1/operate/rooms/{roomId}/end` in-process as the owner: its typed-code
     * check, its close with `4005 room-closed`, the refused rejoin, the
     * results kept and its `room_ended` entry under this listener's source are
     * the route's own. Nothing is sent to any rider's trainer. The answer is
     * the page drawn again from the route's read AFTER the call.
     */
    async function roomChange(
      session: Session,
      form: URLSearchParams,
      owner: Owner,
      client: ClientInfo,
      seam: AdminSeam,
    ): Promise<Response> {
      const gated = await gatedChange(
        session,
        form,
        owner,
        'room_end',
        { path: '/admin/rooms', what: 'Rooms' },
        (fields) =>
          ROOM_ID.test(fields.roomId ?? '') &&
          ROOM_END_REASON_WORDS.includes(fields.reason ?? '') &&
          (fields.confirm ?? '').length <= 64,
      );
      if (gated instanceof Response) return gated;
      const { fields } = gated;
      const roomId = fields.roomId as string;
      const caller = callerOf(owner, session);
      const answer = await seam.dispatch('POST', `${ROOMS_ROUTE}/${roomId}/end`, caller, client, {
        reason: fields.reason,
        confirm: fields.confirm,
      });
      const done = answer.status === 200;
      const shell = await shellOf('/admin/rooms', session);
      const view = { caller, client, seam };
      const page = await roomsPage(
        view,
        shell,
        session.record.strength,
        // A closed room whose list cannot be read back says nothing: "as it was" would be false.
        (after) =>
          done && after === undefined
            ? null
            : { ended: done && !after?.some((room) => room.roomId === roomId) },
        listingAfterChange(view, session, '/admin/rooms'),
      );
      return adminResponse(page, done ? 200 : answer.status === 400 ? 400 : 409, HTML);
    }

    /**
     * Rotate the encryption key from the Keys page (#2650, ADR 0047 D-4,
     * ADR 0069 D-2): through {@link gatedChange}, the word the owner typed
     * bound to the step-up, then ONE call of `POST /v1/operate/keys/rotate`
     * in-process as the owner — its `confirm: 'rotate'` rule, its key lease
     * (`busy` while the maintenance pass holds it) and its
     * `instance_key_rotate` entry under this listener's source are the
     * route's own. `--drop-old`, `rotate-identity` and `reset` stay on the
     * CLI: this sends only `confirm`. The answer is the page drawn again from
     * the keys read AFTER the call.
     */
    async function keyChange(
      session: Session,
      form: URLSearchParams,
      owner: Owner,
      client: ClientInfo,
      seam: AdminSeam,
    ): Promise<Response> {
      const gated = await gatedChange(
        session,
        form,
        owner,
        'key_rotate',
        { path: '/admin/keys', what: 'Keys' },
        (fields) => (fields.confirm ?? '').length <= 16,
      );
      if (gated instanceof Response) return gated;
      const { fields } = gated;
      const caller = callerOf(owner, session);
      const answer = await seam.dispatch('POST', '/v1/operate/keys/rotate', caller, client, {
        confirm: (fields.confirm ?? '').trim(),
      });
      let outcome: { readonly outcome?: unknown; readonly serial?: unknown } = {};
      if (answer.status === 200) {
        try {
          outcome = (await answer.json()) as typeof outcome;
        } catch {
          outcome = {};
        }
      }
      const shell = await shellOf('/admin/keys', session);
      const page = await keysPage(
        shell,
        session.record.strength,
        listener === 'loopback',
        (serial): KeysNotice =>
          outcome.outcome === 'rotated'
            ? { kind: 'rotated', ok: serial !== null && serial === outcome.serial }
            : outcome.outcome === 'busy'
              ? { kind: 'busy' }
              : { kind: 'not-rotated' },
      );
      const done = outcome.outcome === 'rotated';
      return adminResponse(page, done ? 200 : answer.status === 400 ? 400 : 409, HTML);
    }

    /**
     * The emergency kit (#2781, ADR 0080 D-4), on the loopback listener only
     * — the route table's `loopbackOnly`, so the tunnel's place never reaches
     * here: from this origin's page, in a live PASSKEY session carrying its
     * token, with a fresh step-up made for it. The passkey's counter and the
     * `emergency_kit_downloaded` entry are written in ONE transaction BEFORE
     * the kit is handed over, so no kit leaves unlogged and one assertion
     * downloads it once. `Cache-Control: no-store` is the admin headers'.
     */
    async function emergencyKit(
      session: Session,
      form: URLSearchParams,
      owner: Owner,
    ): Promise<Response> {
      const back = { path: '/admin/keys', what: 'Keys' };
      if (session.record.strength !== 'passkey') {
        refuse('step_up');
        return nothingChanged(
          403,
          'The emergency kit needs a passkey sign-in: a one-time code’s session downloads nothing.',
          back,
        );
      }
      const fields = boundFields(ADMIN_CHANGES.emergency_kit.fields, form);
      if (fields === undefined) {
        refuse('step_up');
        return nothingChanged(400, 'That form did not ask for the emergency kit.', back);
      }
      const stepped = await steppedUp(owner, session, 'emergency_kit', fields, form);
      if (stepped === undefined) {
        return nothingChanged(
          403,
          'The passkey check did not pass: the emergency kit needs a fresh check by a confirmed passkey, made for it.',
          back,
        );
      }
      const secrets = options.kitSecrets ?? [];
      if (secrets.length === 0) {
        return nothingChanged(
          409,
          'There is no emergency kit: every secret this instance uses is set in .env, which is your copy of it.',
          back,
        );
      }
      const at = seconds();
      const { value } = await store.recordOperatorAction(
        { actor: { source, athleteId: owner.athleteId }, action: 'emergency_kit_downloaded', at },
        async (inside): Promise<OperatorChange<boolean>> =>
          (await inside.recordAdminPasskeyUse(
            stepped.passkey.id,
            stepped.passkey.signCount,
            stepped.signCount,
            at,
          ))
            ? { outcome: 'done', detail: null, value: true }
            : { outcome: 'refused', detail: null, value: false },
      );
      if (!value) {
        refuse('step_up_counter');
        return nothingChanged(409, 'That passkey was just used elsewhere. Try again.', back);
      }
      const shown =
        options.instanceKeys === undefined ? undefined : await keysView(options.instanceKeys);
      return adminResponse(
        emergencyKitText({
          // `OYL_INSTANCE_ORIGIN`, which the keys are bound to — not this listener's.
          origin: origin.origin,
          card: shown?.card ?? null,
          secrets,
          madeAt: new Date(options.now()),
        }),
        200,
        {
          'content-type': 'text/plain; charset=utf-8',
          'content-disposition': `attachment; filename="${EMERGENCY_KIT_FILE_NAME}"`,
        },
      );
    }

    return async (request, body, client, seam) => {
      // Against DNS rebinding: the page is this listener's, or it is not served.
      if (request.headers.get('host') !== place.host) {
        return standaloneAnswer(WRONG_ADDRESS[listener], 421);
      }
      const url = new URL(request.url);
      const path = url.pathname;
      const revokeId = REVOKE_PATH.exec(path)?.[1];
      // A path the table has as it is, such as the search, is never an id.
      const rider = ROWS.has(path) ? null : RIDER_ADDRESS.exec(path);
      const riderId = rider?.[1];
      const route =
        revokeId !== undefined
          ? '/admin/passkeys/{id}/revoke'
          : riderId !== undefined
            ? rider?.[2] === undefined
              ? RIDER_PAGE
              : `${RIDER_PAGE}/${rider[2]}`
            : path;
      const asked = `${request.method} ${route}`;
      if (asked === 'GET /admin/admin.css') {
        return adminResponse(ADMIN_SHEET, 200, { 'content-type': 'text/css; charset=utf-8' });
      }
      if (asked === 'GET /admin/passkey.js') {
        return adminResponse(PASSKEY_SCRIPT, 200, {
          'content-type': 'text/javascript; charset=utf-8',
        });
      }
      const owner = await ownerNow();
      if (typeof owner === 'string') {
        // A session of an owner who is no longer one goes now, not at its end.
        if (owner === 'owner-key' || owner === 'no-owner') {
          const cookie = await presented(request);
          if (cookie !== undefined) await store.endAdminSession(cookie.sha);
        }
        return plainAnswer(unavailable(owner), 503);
      }
      const tooLarge = (): Response =>
        plainAnswer(
          {
            title: 'Too large',
            heading: 'That form was too large',
            text: '<p>Nothing was changed.</p>',
            next: ADMIN_PAGES,
          },
          413,
        );
      const notAllowed = (methods: readonly string[]): Response =>
        plainAnswer(
          {
            title: 'Not allowed',
            heading: 'Not allowed',
            text: '<p>This admin page does not take that request.</p>',
            next: ADMIN_PAGES,
          },
          405,
          { allow: methods.join(', ') },
        );
      const scripted = ASKED_BY_SCRIPT.has(route);

      if (WITHOUT_SESSION.has(asked)) {
        if (body === 'too-large') return refusalOf(scripted, 'too_large', 413, tooLarge);
        switch (asked) {
          case 'POST /admin/sign-in':
            return signIn(request, body, owner, client);
          case 'POST /admin/sign-in/passkey-options':
            return passkeySignInOptions(request, owner, client);
          case 'POST /admin/sign-in/passkey':
            return passkeySignIn(request, body, owner, client);
          default:
            // The page a browser may open from anywhere, so it restarts no idle clock.
            return (await sessionOf(request, owner)) !== undefined
              ? seeOther(ADMIN_LANDING)
              : signInAnswer(url.searchParams.has('enrolled') ? 'enrolled' : null, 200);
        }
      }
      const row = ROWS.get(route);
      if (row !== undefined && OPEN_PATHS.has(route) && !takes(row, request.method)) {
        return notAllowed(row.methods);
      }

      // Refused by default (ADR 0130 D-2.4): every other request needs a live session, asked
      // here once and before the path, the method or the form is looked at, so that none of
      // them is told apart by somebody who has none.
      const session = await sessionOf(request, owner);
      if (session === undefined) {
        return request.method === 'GET' || request.method === 'HEAD'
          ? seeOther('/admin/sign-in')
          : signInFirst();
      }

      if (row === undefined || !isServed(row, here)) {
        // A path with no route, and so is a loopback-only one (#2781) through the tunnel, and
        // a page about riders that is switched off (#5122).
        return plainAnswer(
          {
            title: 'Not found',
            heading: 'There is no page here',
            text: '<p>There is no admin page at this address.</p>',
            next: ADMIN_PAGES,
          },
          404,
        );
      }
      if (!takes(row, request.method)) return notAllowed(row.methods);

      const form = formOf(body === 'too-large' ? null : body);
      if (request.method === 'POST') {
        if (body === 'too-large') return refusalOf(scripted, 'too_large', 413, tooLarge);
        const ours = fromOurPage(request);
        if (!ours || !(await carriesToken(form, session))) {
          refuse(ours ? 'csrf' : 'origin');
          return refusalOf(scripted, 'refused', 403, refusedForm);
        }
      } else if (!openedHere(request, row)) {
        return notOpenedHere();
      }
      const report =
        route === `${RIDER_PAGE}/suspend` && request.method === 'GET'
          ? reportNamed(url.searchParams.get('report'))
          : null;
      const from: CameFrom =
        route === '/admin/accounts'
          ? { page: pageAsked(url.searchParams) }
          : { account: riderId, report };
      if (row.names === 'riders') {
        const refusal = await mayNotReadRiders(session, row, request.method === 'POST', from);
        if (refusal !== undefined) return refusal;
      }
      if (row.byItself !== true) await used(session);

      if (request.method === 'GET') {
        if (path === '/admin') return seeOther(ADMIN_LANDING);
        const outside = request.headers.get('sec-fetch-site') === 'none';
        if (route === '/admin/riders/{id}/closed') {
          return riderClosed(session, riderId as string);
        }
        const view = { caller: callerOf(owner, session), client, seam };
        const opened =
          riderId === undefined
            ? signedInPage(path, url, owner, session, client, seam, outside)
            : route === RIDER_PAGE
              ? riderPage(view, session, riderId, riderAsked(url.searchParams))
              : riderDecidePage(view, session, riderId, url.search, report);
        return opened.catch(orAsk(session, row, false, from));
      }
      const analysisAction = ANALYSIS_ACTIONS.get(route);
      if (analysisAction !== undefined) {
        return analysisChange(session, form, owner, client, seam, analysisAction);
      }
      const decision = REGISTRATION_ACTIONS.get(route);
      if (decision !== undefined) {
        const page = pageAsked(url.searchParams);
        return registrationChange(session, form, owner, client, seam, decision, page);
      }
      switch (route) {
        case '/admin/riders/search':
          if (!searches.allow(session.record.tokenSha256)) return tooManyPages();
          return ridersFound(
            { caller: callerOf(owner, session), client, seam },
            session,
            searchAsked(form),
          ).catch(orAsk(session, row, true, from));
        case '/admin/audit/search':
          if (!searches.allow(session.record.tokenSha256)) return tooManyPages();
          return auditPage(
            { caller: callerOf(owner, session), client, seam },
            session,
            auditAsked(form, true),
            true,
          ).catch(orAsk(session, row, true, from));
        case '/admin/riders/{id}/email':
          return riderEmailShown(
            { caller: callerOf(owner, session), client, seam },
            session,
            form,
            owner,
            riderId as string,
          ).catch(orAsk(session, row, true, from));
        case '/admin/riders/{id}/suspend':
        case '/admin/riders/{id}/unsuspend':
          return riderDecided(
            { caller: callerOf(owner, session), client, seam },
            session,
            form,
            owner,
            riderId as string,
            route === '/admin/riders/{id}/suspend' ? 'suspend' : 'unsuspend',
          );
        case '/admin/riders/{id}/end-sessions':
        case '/admin/riders/{id}/revoke-device':
          return riderChanged(
            { caller: callerOf(owner, session), client, seam },
            session,
            form,
            owner,
            riderId as string,
            route === '/admin/riders/{id}/end-sessions' ? 'sessions' : 'device',
          ).catch(orAsk(session, row, true, from));
        case '/admin/backups':
          return backupChange(session, form, owner, client, seam);
        case '/admin/rooms/end':
          return roomChange(session, form, owner, client, seam);
        case '/admin/keys/rotate':
          return keyChange(session, form, owner, client, seam);
        case '/admin/keys/emergency-kit':
          return emergencyKit(session, form, owner);
        case '/admin/passkeys/options':
          return enrolOptions(session);
        case '/admin/passkeys/add':
          return enrol(session, form, owner);
        case '/admin/step-up':
          return stepUpOptions(session, form, owner);
        case '/admin/read-check/options':
          return readCheckOptions(session, form, url.search);
        case '/admin/read-check':
          return readCheck(session, form, owner, url.search);
        case '/admin/passkeys/{id}/revoke':
          return revoke(session, form, owner, revokeId as string);
        case '/admin/sign-out':
          return signOut(session);
        default:
          // A form in the route table with nothing to answer it is a defect, not a sign-out.
          throw new Error('an admin form with no handler');
      }
    };
  }

  const tunnel = expected === null ? undefined : placeFor('tunnel', expected, expected);
  /** The admin listener's pages, at the name they were last asked under. */
  let loopback: { readonly label: string; readonly handler: AdminSeamHandler } | undefined;

  /** The RP IDs the admin pages are served at now, on either listener: a passkey for any other works nowhere. */
  async function servedRpIds(): Promise<readonly string[]> {
    return [
      ...(expected !== null && options.mainServesAdmin ? [expected.hostname] : []),
      ...(options.loopbackPort === undefined
        ? []
        : [adminHostName(await adminHostLabel(store, seconds()))]),
    ];
  }

  /**
   * The admin listener's pages, at the instance's own name (#5122, ADR 0130
   * D-2.9), read on every request: a command on the host may have changed it.
   */
  async function loopbackNow(origin: URL, port: number): Promise<AdminSeamHandler> {
    const label = await adminHostLabel(store, seconds());
    if (loopback?.label !== label) {
      const served = new URL(adminAddress(label, port));
      loopback = { label, handler: placeFor('loopback', origin, served) };
    }
    return loopback.handler;
  }

  const { roleOf } = options;
  const riders =
    !options.riderPages || roleOf === undefined || options.loopbackPort === undefined
      ? undefined
      : createRiderData({
          store,
          ownerKey: async () => options.ownerKey ?? (await store.claimedOwnerKey()),
          roleOf,
          now: seconds,
          idleSeconds: ADMIN_IDLE_SECONDS,
          readCheckSeconds: READ_CHECK_SECONDS,
          consentsInForce:
            options.consentsInForce ?? (() => Promise.resolve({ writeUps: false, tactics: false })),
          signIns: options.signIns ?? (() => ({ kept: false, countries: false })),
        });

  return {
    async handle(request, body, client, seam) {
      if (expected === null) {
        return standaloneAnswer(unavailable('origin'), 503);
      }
      // The listener is the ADAPTER's word (`ClientInfo.listener`), never a
      // header's or a peer address's (ADR 0069 D-5).
      const place =
        client.listener !== 'loopback'
          ? tunnel
          : options.loopbackPort === undefined
            ? undefined
            : await loopbackNow(expected, options.loopbackPort);
      if (place === undefined) {
        return standaloneAnswer(NOTHING_HERE, 404);
      }
      return place(request, body, client, seam);
    },

    async flushRefusals() {
      const held = [...refused];
      refused.clear();
      for (const [key, count] of held) {
        const [source, kind] = key.split(':') as [AdminSource, AdminRefusal];
        try {
          await store.recordOperatorAction(
            {
              actor: { source, athleteId: null },
              action: 'admin_refused',
              at: seconds(),
            },
            () => ({
              outcome: 'refused',
              detail: `${kind},refused=${String(Math.min(count, 999_999_999))}`,
              value: undefined,
            }),
          );
        } catch {
          // A count the log cannot take is lost, as a crash loses a minute's.
        }
      }
    },

    sweepRateLimits() {
      rateLimiters.sweep();
    },
    rateLimitSweepPeriodMs: rateLimiters.periodMs(),
    ...(riders === undefined ? {} : { riders }),
  };
}
