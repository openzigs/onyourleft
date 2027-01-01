// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  ADMIN_FORM_LIMIT_BYTES,
  adminInternalError,
  isAdminPath,
  type Admin,
} from './admin/admin.ts';
import type { RiderCall } from './admin/rider-routes.ts';
import type { HostedSettings } from './analysis/hosted-settings.ts';
import type { AnalysisJobs } from './analysis/jobs.ts';
import type { Tactics } from './analysis/tactics.ts';
import type { Caller, Identity } from './auth/identity.ts';
import type { Config } from './config.ts';
import { errorResponse } from './errors.ts';
import { logRequest, logUnhandled, type LogSink } from './log.ts';
import { openApiDocument } from './openapi.ts';
import type { AdminChannel, ClientInfo, InstanceProbes, SidePose } from './route-kit.ts';
import type { History } from './history/history.ts';
import type { InstanceKeys } from './keys/instance-keys.ts';
import { OPERATE_NEEDS_KEYS, type Operate } from './operate/operate.ts';
import type { Rooms } from './rooms/rooms.ts';
import type { Sealed } from './sealed/sealed.ts';
import type { Segments } from './segments/segments.ts';
import type { InstanceRouting } from './routing/routing.ts';
import type { Setup } from './setup/setup.ts';
import { isSetupPath } from './setup/setup-routes.ts';
import { siteResponse } from './site/page.ts';
import { asksForAPage, NOT_FOUND_SHEET, notFoundPage } from './site/welcome.ts';
import type { Sync } from './sync/sync.ts';
import { ROUTES, type Route } from './routes.ts';
import { SEALED_PATH } from '@onyourleft/domain';

/**
 * The instance, as ONE fetch-style function: `Request → Response` (#767,
 * ADR 0037 D-2).
 *
 * Nothing here names Node. `node-listener.ts` is the thin adapter that turns a
 * Node HTTP request into a `Request` and a `Response` back into bytes, and a
 * Durable Object (#781) or any other runtime that speaks WHATWG fetch mounts
 * this same function unchanged. `handler.test.ts` runs a request through each
 * adapter that exists.
 *
 * ## The order a request is answered in
 *
 * 1. **The route**, by path: none is `not_found`; a path with no route for the
 *    method is `method_not_allowed` with an `Allow` header. A `{name}` segment
 *    matches one segment of letters, digits, `_` and `-`, and nothing else —
 *    so a value the route reads from `params` is never a path or a query. A
 *    route marked `sealed: 'only'` is reached only inside `POST /v1/sealed`,
 *    through {@link RouteContext.dispatch} (#1191): on an instance that holds
 *    keys, a plaintext request to it is `sealed_required` HERE, before its body
 *    is read, its session looked up or anything run (#1192, ADR 0047 D-7). An
 *    instance with no keys has no sealed routes and answers it as any other.
 * 2. **The body's size**, before anything else reads it — the route's own
 *    limit where it declares one (only `/v1/sealed` does), the instance's
 *    otherwise. A request that declares more than the limit is refused on its
 *    `content-length`; one that declares nothing is read up to the limit and
 *    refused at the first byte past it — never buffered whole first. So a
 *    stranger cannot make the instance hold an unbounded upload in memory by
 *    leaving the header off. Matching the route first reads no body: a path
 *    is all it needs.
 * 3. **What the route declares it needs** (#772): the instance's accounts
 *    (`unavailable` when this instance was given none), a signed-in session
 *    (`unauthenticated`, with `WWW-Authenticate: Bearer`) — one that is not
 *    awaiting approval unless the route `admitsPending` (#775,
 *    `registration_pending`), and not a suspended athlete's way-out session
 *    unless the route `admitsSuspended` (#898, `account_suspended`), nor, for
 *    a route `held` `whileUnconfirmed`, an account the hosted sign-up still
 *    holds unless the request `narrows` (#3910, `account_unconfirmed`) — and
 *    a JSON object body (`validation_failed`).
 * 4. **Whom the route reaches** (#83) — THE choke point. A route that names
 *    another athlete in its path is called only when `moderation.ts`
 *    §`canSee` says the caller may see them; otherwise the answer is
 *    `not_found`, byte for byte what an athlete who does not exist gets, and
 *    it comes BEFORE the body is looked at, so not even a malformed request
 *    can tell the two apart. A moderators' route is `not_found` to everybody
 *    else, and an owner's route (#2602) to everybody but the owner — asked
 *    straight after the session, so a rider awaiting approval or suspended is
 *    told nothing about it either. No route checks a block for itself.
 * 5. **The route's own answer**, and anything it throws is `internal` in the
 *    one error shape — no message, no stack, no path (#36, ADR 0004 D) — while
 *    the log gets the error's name alone (`log.ts`).
 *
 * ## A main listener that serves no admin pages — #5122
 *
 * On the project's hosted instance, and with Funnel on, the main listener has
 * no `/admin` ({@link mainListenerServesAdmin}, ADR 0130 D-2.2), and no
 * instance's main listener has a `/setup` (ADR 0080 D-1). Such a request goes
 * the way of every other and finds no route, so its status, headers and body
 * are those the same request gets for a path that does not exist, the page for
 * a browser (#5114) included. It is never answered in front of the table: an
 * answer made there is one more thing that can differ from a missing route's.
 *
 * ## A rider's app is on another origin — #777
 *
 * The app a rider connects from is served from its own origin (a web host, or
 * `https://localhost` inside the Android shell), never from the instance's, so
 * every call it makes is cross-origin and a browser refuses to hand it the
 * answer unless the instance says it may. So:
 *
 * - **Every response carries `Access-Control-Allow-Origin: *`**, errors
 *   included, so a refusal reaches the app as the refusal rather than as a
 *   network error the rider cannot act on.
 * - **An `OPTIONS` preflight to a path a route serves is `204`**, naming that
 *   path's methods and the two request headers the app sends
 *   (`authorization`, `content-type`). An `OPTIONS` to no route is `not_found`,
 *   as any other method there is.
 *
 * ⚠️ **`*` and not a list of origins, and that is safe here because nothing
 * the API answers rides on ambient authority**: a session is a bearer token
 * the app puts in `Authorization` itself, so a page on another origin that
 * calls the instance holds exactly what it could send with `curl`.
 * `Access-Control-Allow-Credentials` is therefore never sent, and must not be
 * — with it, `*` is refused by browsers, and a list of origins that did carry
 * credentials would be a different threat model.
 *
 * ⚠️ **Since #2641 the instance sets and reads ONE cookie, and only under
 * `/admin`** (ADR 0069 D-4): the owner's admin session, `__Host-oyl-admin`,
 * set and read by `admin/admin.ts` alone and never by a route of the table.
 * An `/admin` request is answered by that layer BEFORE the table is matched,
 * with `admin/headers.ts` §`ADMIN_HEADERS` — no `Access-Control-Allow-Origin`
 * and no other CORS header — and never passes through {@link ALWAYS}. So `*`
 * stays safe on every other path: no `/v1/*` route, `/health`, `/report` or
 * any other reads the cookie, and a request carrying it is answered byte for
 * byte as one without it (`admin/admin-api.test.ts`). The admin layer reaches
 * a route only in-process, through `dispatchAsOwner`: a plaintext
 * `/v1/operate/*` request is `sealed_required` with or without the cookie.
 *
 * **A preflight reaches nobody** (#891's choke point, step 4): it calls no
 * route and reads no store, and its answer depends on the PATH's shape alone
 * — the same `204` for an athlete who exists, one who blocked the caller and
 * one who does not, and for a moderators' route the same list of methods a
 * `method_not_allowed` there already names to anybody. A browser sends no
 * `Authorization` on a preflight, so there is no caller to ask the choke point
 * about; the real request that follows is asked, as every request is.
 */

export type Handler = (request: Request, client?: ClientInfo) => Promise<Response>;

export interface HandlerOptions {
  readonly config: Config;
  readonly version: string;
  readonly notices: string;
  readonly log: LogSink;
  /** The route table. The production one unless a test hands its own. */
  readonly routes?: readonly Route[];
  /** Milliseconds, for the log's duration. */
  readonly now?: () => number;
  /**
   * The instance's accounts (#772). Absent, every route that needs them
   * answers `unavailable`: the Node entry point does not open a database yet
   * (the self-hosted box's wiring is #780's), so it serves the metadata alone.
   */
  readonly identity?: Identity;
  /** What `/ready`, `/metrics` and a room's start ask (#780, #791). */
  readonly probes?: InstanceProbes;
  /**
   * Called as each response goes out: the route PATTERN it matched (or
   * `null`), its status, and its error code when it is an error — what
   * `/metrics` counts (`metrics.ts`). Never the path, never a value.
   */
  readonly observe?: (route: string | null, status: number, code: string | undefined) => void;
  /**
   * Sync (#37, #776): the store and the blobs a device syncs through. Absent,
   * every route that needs it answers `unavailable`, as for identity.
   */
  readonly sync?: Sync;
  /**
   * The history index (#835, ADR 0040). Absent, every route that needs it
   * answers `unavailable`, and a device's analysis runs without history.
   */
  readonly history?: History;
  /**
   * Riders' rooms (#784, #785). Absent, every route that needs them answers
   * `unavailable`: an instance with no accounts has no rooms to make.
   */
  readonly rooms?: Rooms;
  /**
   * Analysis jobs (#1095, ADR 0046 D-11). Absent, every route that needs them
   * answers `unavailable`.
   */
  readonly analysis?: AnalysisJobs;
  /**
   * A rider's own hosted key and consent (#1199). Absent, every route that
   * needs them answers `unavailable`.
   */
  readonly hostedSettings?: HostedSettings;
  /**
   * Model-chosen lap-race bot tactics (#2709, ADR 0071). Absent, every route
   * that needs them answers `unavailable`.
   */
  readonly tactics?: Tactics;
  /**
   * The side camera's pictures (#1106). Absent, the route that needs them
   * answers `unavailable`.
   */
  readonly sidePose?: SidePose;
  /**
   * Published segments and their boards (#68). Absent, every route that needs
   * them answers `unavailable`.
   */
  readonly segments?: Segments;
  /**
   * The route planner's roads and heights (#2008). Absent, every route that
   * needs them answers `unavailable`.
   */
  readonly routing?: InstanceRouting;
  /**
   * The owner's Operate area (#2602). Absent, every route that needs it
   * answers `unavailable`.
   */
  readonly operate?: Operate;
  /**
   * The instance's own keys (#1189, ADR 0047 D-4). Absent, `GET
   * /v1/instance/keys` answers `unavailable`.
   */
  readonly instanceKeys?: InstanceKeys;
  /**
   * Sealed requests (#1191, ADR 0047 D-9): the replay record, the clock and
   * the HPKE port. Absent, `POST /v1/sealed` answers `unavailable`.
   */
  readonly sealed?: Sealed;
  /**
   * The instance's own admin pages (#2641, ADR 0069): mounted only when the
   * operator set `OYL_INSTANCE_ADMIN_PAGES=on`. Absent, `/admin` is
   * `not_found`, as any path with no route is; and so it is on a main
   * listener that has none ({@link mainListenerServesAdmin}).
   */
  readonly admin?: Admin;
  /**
   * The first-run setup wizard (#2784, ADR 0080 D-1): asked only for a
   * `/setup` path on the LOOPBACK listener, and only while the setup is open.
   * Through the tunnel, and once the setup is done, `/setup` is `not_found`,
   * as any path with no route is.
   */
  readonly setup?: Setup;
}

/**
 * Whether this instance's MAIN listener has the admin pages (#5122, ADR 0130
 * D-2.2). Not on the project's hosted instance, where they are reached on the
 * admin listener alone, whatever stands in front of the main one; and not with
 * Funnel on (#2805, ADR 0079 D-3). Every other instance keeps the way through
 * its tunnel, as ADR 0069 has it. Read from the operator's configuration and
 * from nothing a request carries.
 */
export function mainListenerServesAdmin(
  config: Pick<Config, 'projectDocuments' | 'remotePath'>,
): boolean {
  return config.projectDocuments !== true && config.remotePath !== 'funnel';
}

/** A path parameter's value: one segment, of these characters only. */
const PARAMETER = /^[A-Za-z0-9_-]{1,128}$/;

/** The route's `{name}` values when `pathname` matches its pattern, or `undefined`. */
export function matchPath(pattern: string, pathname: string): Record<string, string> | undefined {
  const want = pattern.split('/');
  const have = pathname.split('/');
  if (want.length !== have.length) return undefined;
  const params: Record<string, string> = {};
  for (const [index, segment] of want.entries()) {
    const value = have[index] as string;
    const name = /^\{([A-Za-z]+)\}$/.exec(segment)?.[1];
    if (name === undefined) {
      if (segment !== value) return undefined;
    } else {
      if (!PARAMETER.test(value)) return undefined;
      params[name] = value;
    }
  }
  return params;
}

/**
 * The body as a JSON object, or `undefined` when it is not one. No body at all
 * — none, or none of length — is the empty object: a `DELETE` sent with
 * nothing is then told what the route wants (#898's step-up), not that
 * nothing is not JSON.
 */
function jsonObject(body: Uint8Array | null): Record<string, unknown> | undefined {
  if (body === null || body.byteLength === 0) return {};
  try {
    const parsed: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body));
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Whether a held route's body only narrows (#3988): exactly one field, the
 * one `narrows` names, with a value it says narrows. A second field of any
 * name is held, so no handler can read a widening field past the hold.
 */
function onlyNarrows(
  narrows: NonNullable<Route['narrows']>,
  body: Record<string, unknown> | undefined,
): boolean {
  if (body === undefined) return false;
  const fields = Object.keys(body);
  return fields.length === 1 && fields[0] === narrows.field && narrows.to(body[narrows.field]);
}

/** Headers every response carries, whatever produced it. */
const ALWAYS = {
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
  // #777: a rider's app is on another origin. See the header.
  'access-control-allow-origin': '*',
};

/** The request headers a rider's app sends, which a preflight must allow. */
const PREFLIGHT_HEADERS = 'authorization, content-type';

/**
 * How long a browser may keep a preflight's answer, in seconds: two hours,
 * the most Chromium (and so the Android shell's WebView) honours (#2776). A
 * sealed call carries `authorization` and a JSON body, so it cannot be a
 * simple request; this makes its `OPTIONS` one round trip in two hours
 * rather than one in ten minutes.
 */
const PREFLIGHT_MAX_AGE_SECONDS = 2 * 60 * 60;

/** What the log and `/metrics` name every `/admin` request by: the pattern, never the path. */
const ADMIN_ROUTE = '/admin';

/** What the log and `/metrics` name every `/setup` request by (#2784). */
const SETUP_ROUTE = '/setup';

/** Past the limit: the request is refused rather than read further. */
const TOO_LARGE = Symbol('too large');

/**
 * The body's bytes, reading at most `limit + 1` of them, or {@link TOO_LARGE}.
 * `null` when the request has no body.
 */
async function boundedBody(
  request: Request,
  limit: number,
): Promise<Uint8Array | null | typeof TOO_LARGE> {
  const declared = request.headers.get('content-length');
  if (declared !== null && /^[0-9]+$/.test(declared) && Number(declared) > limit) return TOO_LARGE;
  if (request.body === null) return null;
  // `@types/node` types a request body as `ReadableStream<any>`; a WHATWG body is bytes.
  const reader = (request.body as ReadableStream<Uint8Array>).getReader();
  const chunks: Uint8Array[] = [];
  let read = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      read += value.byteLength;
      if (read > limit) return TOO_LARGE;
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  const body = new Uint8Array(read);
  let at = 0;
  for (const chunk of chunks) {
    body.set(chunk, at);
    at += chunk.byteLength;
  }
  return body;
}

/** An error response's `error.code`, read from a copy of its body; `undefined` for anything else. */
async function errorCodeOf(response: Response): Promise<string | undefined> {
  if (response.status < 400) return undefined;
  if (!(response.headers.get('content-type') ?? '').startsWith('application/json'))
    return undefined;
  try {
    const body = (await response.clone().json()) as { error?: { code?: unknown } };
    return typeof body.error?.code === 'string' ? body.error.code : undefined;
  } catch {
    return undefined;
  }
}

function withHeaders(response: Response): Response {
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(ALWAYS)) headers.set(name, value);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export function createHandler(options: HandlerOptions): Handler {
  const table = options.routes ?? ROUTES;
  // #5114: a route this instance does not have is not in its table at all.
  const routes = table.filter((route) => route.served?.(options.config) ?? true);
  // #1192 (ADR 0047 D-7): an instance with keys refuses a plaintext request to
  // a sealed-only route; one with none has no sealed routes at all.
  // Asked per request: a test's listener may be handed its keys once it has a port.
  const sealsRoutes = (): boolean =>
    options.sealed !== undefined && options.instanceKeys?.configured === true;
  // An opened sealed request never reaches `/v1/sealed` again, nor an admin or
  // a setup path on any listener (#5122): neither is ever a route in there.
  const innerRoutes = routes.filter(
    ({ path }) => path !== SEALED_PATH && !isAdminPath(path) && !isSetupPath(path),
  );
  const now = options.now ?? (() => performance.now());
  const specification = openApiDocument(table);

  /**
   * Whether `client`'s listener has the admin pages. The listener is the
   * ADAPTER's word, never a header's (ADR 0069 D-5): one it did not name is
   * the main one.
   */
  const servesAdmin = (client: ClientInfo): boolean =>
    client.listener === 'loopback' || mainListenerServesAdmin(options.config);

  /** Step 4: whether the caller may reach whom the route reaches. */
  async function reachable(
    matched: Route,
    params: Record<string, string>,
    caller: Caller | undefined,
  ): Promise<boolean> {
    const reach = matched.reaches;
    if (reach === 'own') return true;
    if (typeof reach === 'object' && 'exempt' in reach) return true;
    const moderation = options.identity?.moderation;
    if (caller === undefined || moderation === undefined) return false;
    if (reach === 'moderation') return (await moderation.roleOf(caller.athleteId)) !== undefined;
    // #2602: the owner's, and not the deputy's (ADR 0046 D-9 Q9).
    if (reach === 'owner') return (await moderation.roleOf(caller.athleteId)) === 'owner';
    const subject = params[reach.athlete];
    return subject !== undefined && (await moderation.canSee(caller.athleteId, subject));
  }

  /**
   * Whether this answer is a person's browser finding nothing at an address
   * of the project's hosted instance (#5114): it gets a page, with the same
   * status. Only where there is a site; only a `GET` or a `HEAD` that asks for
   * HTML by name, which no app or API caller does; and only an address with no
   * route, or one whose route is a page this instance does not serve. ⚠️ A
   * route that answers `not_found` about an athlete is JSON to everybody.
   */
  function isMissingPage(request: Request, route: Route | undefined, response: Response): boolean {
    return (
      options.config.projectDocuments === true &&
      response.status === 404 &&
      (request.method === 'GET' || request.method === 'HEAD') &&
      (route === undefined || route.response.contentType === 'text/html') &&
      asksForAPage(request.headers.get('accept'))
    );
  }

  async function answer(
    matched: Route,
    params: Record<string, string>,
    request: Request,
    url: URL,
    body: Uint8Array | null,
    client: ClientInfo,
    sealedRequest: boolean,
    asOwner?: { readonly caller: Caller; readonly channel: AdminChannel },
  ): Promise<Response> {
    const identity = options.identity;
    // #2602 (ADR 0047 D-7, D-13): the owner's area is never served in
    // plaintext. An instance that seals nothing has none, and says why.
    if (matched.reaches === 'owner' && !sealsRoutes()) {
      return errorResponse('unavailable', { message: OPERATE_NEEDS_KEYS });
    }
    if (matched.identity === true && identity === undefined) return errorResponse('unavailable');
    if (matched.sync === true && options.sync === undefined) return errorResponse('unavailable');
    if (matched.history === true && options.history === undefined) {
      return errorResponse('unavailable');
    }
    if (matched.rooms === true && options.rooms === undefined) return errorResponse('unavailable');
    if (matched.analysis === true && options.analysis === undefined) {
      return errorResponse('unavailable');
    }
    if (matched.hostedSettings === true && options.hostedSettings === undefined) {
      return errorResponse('unavailable');
    }
    if (matched.tactics === true && options.tactics === undefined) {
      return errorResponse('unavailable');
    }
    if (matched.sidePose === true && options.sidePose === undefined) {
      return errorResponse('unavailable');
    }
    if (matched.segments === true && options.segments === undefined) {
      return errorResponse('unavailable');
    }
    if (matched.routing === true && options.routing === undefined) {
      return errorResponse('unavailable');
    }
    if (matched.operate === true && options.operate === undefined) {
      return errorResponse('unavailable');
    }
    let caller: Caller | undefined;
    if (matched.auth === 'session') {
      // The admin seam's caller is the owner the admin layer signed in: no
      // bearer token is minted or looked up (ADR 0069 D-2). Every check
      // below runs on it as on any other.
      caller =
        asOwner?.caller ?? (await identity?.authenticate(request.headers.get('authorization')));
      if (caller === undefined) {
        return errorResponse('unauthenticated', { headers: { 'www-authenticate': 'Bearer' } });
      }
      // #2602: the owner's routes are not there for anybody else — not even
      // to say their account is awaiting approval or suspended.
      if (matched.reaches === 'owner' && !(await reachable(matched, params, caller))) {
        return errorResponse('not_found');
      }
      // An athlete awaiting approval reaches their own account and nothing
      // else (#775): not other riders, not rooms, not reports.
      if (caller.standing === 'pending' && matched.admitsPending !== true) {
        return errorResponse('registration_pending');
      }
      // A suspended athlete's way-out session (#898) reaches the account
      // export and deletion, and nothing else: not even their own profile.
      if (caller.standing === 'suspended' && matched.admitsSuspended !== true) {
        return errorResponse('account_suspended');
      }
      // #3910 (ADR 0105 D-7): on the hosted sign-up, nothing a rider sends is
      // kept, and nothing spent, until their address is confirmed and their
      // consent given — except a request that only narrows what is out there.
      // A non-GET route that declares neither is held: a route added without
      // a choice fails closed, not open (#3910's security review).
      const held =
        matched.whileUnconfirmed === 'held' ||
        (matched.whileUnconfirmed === undefined && matched.method !== 'GET');
      if (held && (await identity?.writesHeld(caller)) === true) {
        if (matched.narrows === undefined || !onlyNarrows(matched.narrows, jsonObject(body))) {
          return errorResponse('account_unconfirmed');
        }
      }
    }
    if (!(await reachable(matched, params, caller))) return errorResponse('not_found');
    const parsed = matched.request === undefined ? {} : jsonObject(body);
    if (parsed === undefined) {
      return errorResponse('validation_failed', {
        fields: [{ field: 'body', problem: 'must be a JSON object' }],
      });
    }
    return matched.handle({
      request,
      url,
      body,
      json: parsed,
      params,
      client,
      config: options.config,
      log: options.log,
      version: options.version,
      notices: options.notices,
      specification,
      identity,
      caller,
      sync: options.sync,
      history: options.history,
      rooms: options.rooms,
      analysis: options.analysis,
      hostedSettings: options.hostedSettings,
      tactics: options.tactics,
      sidePose: options.sidePose,
      segments: options.segments,
      routing: options.routing,
      operate: options.operate,
      instanceKeys: options.instanceKeys,
      probes: options.probes,
      sealed: options.sealed,
      sealedRequest,
      ...(asOwner === undefined ? {} : { adminChannel: asOwner.channel }),
      dispatch: dispatchInner,
    });
  }

  /**
   * An opened sealed request's inner request (#1191): matched against the same
   * table, its body held to the instance's ordinary limit, and answered by
   * {@link answer} with every check the route declares.
   */
  async function dispatchInner(
    request: Request,
    body: Uint8Array | null,
    client: ClientInfo,
  ): Promise<Response> {
    const url = new URL(request.url);
    const atPath = innerRoutes.flatMap((candidate) => {
      const params = matchPath(candidate.path, url.pathname);
      return params === undefined ? [] : [{ candidate, params }];
    });
    const found = atPath.find(({ candidate }) => candidate.method === request.method);
    if (found === undefined) {
      return atPath.length > 0 ? errorResponse('method_not_allowed') : errorResponse('not_found');
    }
    if (body !== null && body.byteLength > options.config.bodyLimitBytes) {
      return errorResponse('payload_too_large');
    }
    return answer(found.candidate, found.params, request, url, body, client, true);
  }

  /**
   * The admin seam (#2641, ADR 0069 D-2): a route of the table called
   * in-process AS THE OWNER, for a fixed `(method, path)` the admin layer
   * names — never one from the browser. A `GET` reaches only a route marked
   * `admin: 'read'`, and since #2648 a `POST` or `DELETE` only one marked
   * `'change'`, or, for the admin listener with the pages about riders on
   * (#5119), `'rider-pages'`; any other is `not_found` before it is called. One that is
   * runs through {@link answer}, so its `reaches` check, its validation and
   * its log write run unchanged — the log's source the channel's, read from
   * the marker this sets (ADR 0069 D-8). `body` is the JSON the admin layer
   * built from a form it checked. ⚠️ It asks for the listener again (#5122):
   * for one that has no admin pages, every route is `not_found`.
   */
  async function dispatchAsOwner(
    method: 'GET' | 'POST' | 'DELETE',
    path: string,
    owner: Caller,
    client: ClientInfo,
    body?: Readonly<Record<string, unknown>>,
  ): Promise<Response> {
    if (!servesAdmin(client)) return errorResponse('not_found');
    // The origin the Node listener builds every request URL on, never a host anybody typed.
    const url = new URL(`http://instance.invalid${path}`);
    const riderPages = options.admin?.riders !== undefined && client.listener === 'loopback';
    const admitted = (route: Route): boolean =>
      method === 'GET'
        ? route.admin === 'read'
        : route.admin === 'change' || (route.admin === 'rider-pages' && riderPages);
    const bytes = body === undefined ? null : new TextEncoder().encode(JSON.stringify(body));
    for (const candidate of innerRoutes) {
      const params = matchPath(candidate.path, url.pathname);
      if (params === undefined || candidate.method !== method) continue;
      if (!admitted(candidate)) break;
      if (bytes !== null && bytes.byteLength > options.config.bodyLimitBytes) {
        return errorResponse('payload_too_large');
      }
      return answer(
        candidate,
        params,
        new Request(url, {
          method,
          ...(bytes === null
            ? {}
            : { headers: { 'content-type': 'application/json' }, body: bytes }),
        }),
        url,
        bytes,
        client,
        false,
        // The listener is the adapter's word (`ClientInfo.listener`, ADR 0069 D-5).
        { caller: owner, channel: client.listener === 'loopback' ? 'loopback' : 'tunnel' },
      );
    }
    return errorResponse('not_found');
  }

  /**
   * The riders' seam (#5119, ADR 0130 D-3): a route of `rider-routes.ts`'s own
   * table, which no request is ever matched to, called in-process for the
   * admin LISTENER alone and only where the pages about riders are switched
   * on. ⚠️ The listener is the adapter's word: a request that names none is
   * the main one's. That it is the owner's is asked again there.
   */
  async function dispatchRiders(
    method: string,
    path: string,
    client: ClientInfo,
    call: RiderCall,
  ): Promise<Response> {
    const riders = options.admin?.riders;
    if (riders === undefined || client.listener !== 'loopback') return errorResponse('not_found');
    return riders.answer(method, path, call);
  }

  /**
   * An `/admin` request (#2641): answered by the admin layer BEFORE the table
   * is matched, and sent with the admin headers alone — never {@link ALWAYS}'s
   * CORS `*`. Logged and counted by the pattern, never the path.
   */
  async function answerAdmin(
    admin: Admin,
    request: Request,
    client: ClientInfo,
  ): Promise<Response> {
    const started = now();
    let response: Response;
    try {
      const body =
        request.method === 'POST' ? await boundedBody(request, ADMIN_FORM_LIMIT_BYTES) : null;
      response = await admin.handle(request, body === TOO_LARGE ? 'too-large' : body, client, {
        dispatch: dispatchAsOwner,
        riders: dispatchRiders,
        failed: (error) => {
          logUnhandled(options.log, ADMIN_ROUTE, error);
        },
      });
    } catch (error) {
      logUnhandled(options.log, ADMIN_ROUTE, error);
      response = await adminInternalError();
    }
    logRequest(options.log, {
      method: request.method,
      route: ADMIN_ROUTE,
      status: response.status,
      ms: now() - started,
    });
    options.observe?.(ADMIN_ROUTE, response.status, undefined);
    return response;
  }

  /**
   * A `/setup` request on the loopback listener (#2784), while the setup is
   * open: answered with the admin headers, logged and counted by the
   * pattern. `undefined` once the setup is done: the route table answers it.
   */
  async function answerSetup(
    setup: Setup,
    request: Request,
    client: ClientInfo,
  ): Promise<Response | undefined> {
    const started = now();
    let response: Response | undefined;
    try {
      response = await setup.handle(
        request,
        async () => {
          const body = await boundedBody(request, ADMIN_FORM_LIMIT_BYTES);
          return body === TOO_LARGE ? 'too-large' : body;
        },
        client,
      );
    } catch (error) {
      logUnhandled(options.log, SETUP_ROUTE, error);
      response = await adminInternalError();
    }
    if (response === undefined) return undefined;
    logRequest(options.log, {
      method: request.method,
      route: SETUP_ROUTE,
      status: response.status,
      ms: now() - started,
    });
    options.observe?.(SETUP_ROUTE, response.status, undefined);
    return response;
  }

  return async (request, client = { address: null }) => {
    const pathname = new URL(request.url).pathname;
    // #5122: a path this listener does not have, whatever the table comes to
    // hold. It is matched to no route below, and answered as any missing one.
    const notHere =
      (isAdminPath(pathname) && !servesAdmin(client)) ||
      (isSetupPath(pathname) && client.listener !== 'loopback');
    if (options.admin !== undefined && isAdminPath(pathname) && !notHere) {
      return answerAdmin(options.admin, request, client);
    }
    // The listener is the ADAPTER's word, never a header's (ADR 0069 D-5).
    if (options.setup !== undefined && client.listener === 'loopback' && isSetupPath(pathname)) {
      const answered = await answerSetup(options.setup, request, client);
      if (answered !== undefined) return answered;
    }
    const started = now();
    let route: Route | undefined;
    let response: Response;
    try {
      const url = new URL(request.url);
      const atPath = (notHere ? [] : routes).flatMap((candidate) => {
        const params = matchPath(candidate.path, url.pathname);
        return params === undefined ? [] : [{ candidate, params }];
      });
      const found =
        atPath.find(({ candidate }) => candidate.method === request.method) ??
        (request.method === 'HEAD'
          ? atPath.find(({ candidate }) => candidate.head === true)
          : undefined);
      const limit = found?.candidate.bodyLimit?.(options.config) ?? options.config.bodyLimitBytes;
      // #1192: refused before a byte of the body is read or anything else asked.
      const refusedPlaintext = found?.candidate.sealed === 'only' && sealsRoutes();
      const body = refusedPlaintext ? null : await boundedBody(request, limit);
      if (refusedPlaintext) {
        route = found?.candidate;
        response = errorResponse('sealed_required');
      } else if (body === TOO_LARGE) {
        response = errorResponse('payload_too_large');
      } else {
        route = found?.candidate;
        if (found === undefined && request.method === 'OPTIONS' && atPath.length > 0) {
          // #777: a CORS preflight. The header says why this is safe.
          response = new Response(null, {
            status: 204,
            headers: {
              'access-control-allow-methods': [
                ...new Set(atPath.map(({ candidate }) => candidate.method)),
              ].join(', '),
              'access-control-allow-headers': PREFLIGHT_HEADERS,
              'access-control-max-age': String(PREFLIGHT_MAX_AGE_SECONDS),
            },
          });
        } else if (found !== undefined) {
          response = await answer(found.candidate, found.params, request, url, body, client, false);
        } else if (atPath.length > 0) {
          response = errorResponse('method_not_allowed', {
            headers: {
              allow: [
                ...new Set(
                  atPath.flatMap(({ candidate }) =>
                    candidate.head === true ? [candidate.method, 'HEAD'] : [candidate.method],
                  ),
                ),
              ].join(', '),
            },
          });
        } else {
          response = errorResponse('not_found');
        }
      }
    } catch (error) {
      logUnhandled(options.log, route?.path ?? null, error);
      response = errorResponse('internal');
    }
    logRequest(options.log, {
      method: request.method,
      route: route?.path ?? null,
      status: response.status,
      ms: now() - started,
    });
    if (options.observe !== undefined) {
      options.observe(route?.path ?? null, response.status, await errorCodeOf(response));
    }
    // #5114: after the log and the count, which say what they always have.
    if (isMissingPage(request, route, response)) {
      response = await siteResponse(notFoundPage(options.config), response.status, NOT_FOUND_SHEET);
    }
    // A `HEAD` route's own answer is its `GET`'s, less the body.
    if (request.method === 'HEAD' && route?.head === true) {
      response = new Response(null, { status: response.status, headers: response.headers });
    }
    return withHeaders(response);
  };
}
