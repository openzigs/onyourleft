// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * What a route IS: the types the route table is written in, and the one JSON
 * response helper (#36). A module of its own so `routes.ts` and
 * `auth/routes.ts` can both use it without importing each other.
 */

import type { Readiness } from './readiness.ts';
import type { HostedSettings } from './analysis/hosted-settings.ts';
import type { AnalysisJobs } from './analysis/jobs.ts';
import type { Tactics } from './analysis/tactics.ts';
import type { Caller, Identity } from './auth/identity.ts';
import type { Config } from './config.ts';
import type { History } from './history/history.ts';
import type { InstanceKeys } from './keys/instance-keys.ts';
import type { LogSink } from './log.ts';
import type { Operate } from './operate/operate.ts';
import type { Rooms } from './rooms/rooms.ts';
import type { Sealed } from './sealed/sealed.ts';
import type { Events } from './events/events.ts';
import type { Segments } from './segments/segments.ts';
import type { InstanceRouting } from './routing/routing.ts';
import type { Sync } from './sync/sync.ts';
import { JSON_TYPE, type ErrorCode, type FieldProblem } from './errors.ts';

/** The subset of JSON Schema the specification uses, and the contract test checks. */
export type Schema =
  | {
      /** `['object', 'null']` for an object that may be absent (#1199's settings). */
      readonly type: 'object' | ['object', 'null'];
      readonly description?: string;
      readonly properties: Readonly<Record<string, Schema>>;
      readonly required: readonly string[];
      readonly additionalProperties: false;
    }
  | { readonly type: 'object'; readonly description: string }
  | { readonly type: 'array'; readonly items: Schema }
  | { readonly type: 'string' | ['string', 'null']; readonly format?: 'uri' }
  | {
      readonly type:
        | 'integer'
        | 'number'
        | 'boolean'
        | ['integer', 'null']
        | ['number', 'null']
        | ['boolean', 'null'];
    }
  | { readonly type: 'string'; readonly enum: readonly string[] }
  | { readonly $ref: string };

/** What a look at a side-camera picture answers (#1106): the model's own words, for the device to read. */
export interface SidePoseAnswer {
  readonly answer: string;
}

export type SidePoseOutcome =
  | { readonly ok: true; readonly value: SidePoseAnswer }
  | { readonly ok: false; readonly code: ErrorCode; readonly fields?: readonly FieldProblem[] };

/**
 * What the side camera's route asks for (#1106) — `camera/side-pose.ts` is
 * what answers it.
 *
 * ⚠️ **Declared here rather than imported from there, on purpose.** Every
 * route module imports this file, the history index's among them, and
 * `history/no-picture.test.ts` holds that the index reaches no module about a
 * picture, however indirectly. A type imported from `camera/` would put every
 * picture module one step from all of them.
 */
export interface SidePose {
  /** Show the caller's picture to the model they named, and answer what it said. */
  look(
    caller: Caller,
    body: Readonly<Record<string, unknown>>,
    signal: AbortSignal,
  ): Promise<SidePoseOutcome>;
}

/** Who sent a request, as far as the adapter in front of the handler knows. */
export interface ClientInfo {
  /** The peer's address, for rate limits only — never logged. `null` when unknown. */
  readonly address: string | null;
  /**
   * `loopback` when the request came in on the admin pages' loopback
   * listener (#2643, ADR 0069 D-5), set by the ADAPTER that owns that
   * listener and by nothing else — never by a header or a peer address.
   * Absent: the main listener.
   */
  readonly listener?: 'loopback';
}

/**
 * What a running instance can say about itself and its rooms (#780, #791),
 * handed to the handler by `instance.ts`. Absent — a test's handler, or a
 * mount with no rooms — `/ready` is not ready and `/metrics` is not served.
 */
export interface InstanceProbes {
  ready(): Promise<Readiness>;
  /**
   * The metrics document, when the operator turned it on
   * (`OYL_INSTANCE_METRICS`) — for a request whose `Authorization` carries
   * the operator's token; `undefined` for any other.
   */
  readonly metrics?: (authorization: string | null) => Promise<string | undefined>;
  /**
   * Start a race's countdown, for an athlete seated and connected in it — the
   * rule #785 decided (`room/node/room-host.ts` §`start`).
   */
  readonly startRoom?: (roomId: string, athleteId: string) => Promise<'started' | 'not_found'>;
  /** Who sits in a seat of a room a worker holds, and its tick (#789), or `undefined`. */
  readonly seatOf?: (
    roomId: string,
    riderId: number,
  ) => Promise<{ readonly athleteId: string; readonly tick: number } | undefined>;
  /** Take a rider out of a room a worker holds, for its life (#789). `false` when none holds it. */
  readonly removeFromRoom?: (roomId: string, athleteId: string) => Promise<boolean>;
  /**
   * After a removal from a room is logged and the rider's socket closed
   * (#876): the room's Discord voice channel rotated and the rotation logged
   * (`voice/voice-moderation.ts`). Never throws; nothing where voice is off.
   */
  readonly afterRoomRemoval?: (removal: {
    readonly roomId: string;
    readonly actorId: string;
    readonly targetId: string;
    readonly logId: number;
  }) => Promise<void>;
  /** After a suspension is logged (#876): every room with voice the athlete is in, rotated. */
  readonly afterSuspension?: (suspension: {
    readonly actorId: string;
    readonly targetId: string;
    readonly logId: number;
  }) => Promise<void>;
}

/** What a route is handed. */
export interface RouteContext {
  readonly request: Request;
  readonly url: URL;
  /**
   * The request's body, already read — within the instance's limit, or the
   * route would not have been called. `null` when there is none. A route reads
   * this and never `request.body`, which the size check has consumed.
   */
  readonly body: Uint8Array | null;
  /** The body parsed as a JSON object, for a route that declares a `request` schema. */
  readonly json: Readonly<Record<string, unknown>>;
  /** The values of the path's `{name}` segments. */
  readonly params: Readonly<Record<string, string>>;
  readonly client: ClientInfo;
  readonly config: Config;
  /**
   * The instance's own sink, for a route that says something about the
   * instance itself (#3882: security.txt's expiry). Every line goes through
   * `log.ts`'s allowlist, as the handler's own do.
   */
  readonly log: LogSink;
  /** The instance's package version. */
  readonly version: string;
  /** The instance's own third-party notices document. */
  readonly notices: string;
  /** The generated specification. */
  readonly specification: unknown;
  /** Identity (#772). Present for every route that declares `identity`; the handler sees to it. */
  readonly identity: Identity | undefined;
  /** The signed-in caller, for a route that declares `auth: 'session'`. */
  readonly caller: Caller | undefined;
  /** Sync (#37, #776). Present for every route that declares `sync`; the handler sees to it. */
  readonly sync: Sync | undefined;
  /** The history index (#835). Present for every route that declares `history`; the handler sees to it. */
  readonly history: History | undefined;
  /** Riders' rooms (#784, #785). Present for every route that declares `rooms`; the handler sees to it. */
  readonly rooms: Rooms | undefined;
  /** Analysis jobs (#1095). Present for every route that declares `analysis`; the handler sees to it. */
  readonly analysis: AnalysisJobs | undefined;
  /** A rider's own hosted key and consent (#1199). Present for every route that declares `hostedSettings`. */
  readonly hostedSettings: HostedSettings | undefined;
  /** Model-chosen bot tactics (#2709). Present for every route that declares `tactics`. */
  readonly tactics: Tactics | undefined;
  /** The side camera's pictures (#1106). Present for every route that declares `sidePose`. */
  readonly sidePose: SidePose | undefined;
  /** Published segments and their boards (#68). Present for every route that declares `segments`. */
  readonly segments: Segments | undefined;
  /** Upcoming group rides (#5129). Present for every route that declares `events`. */
  readonly events: Events | undefined;
  /** The route planner's roads and heights (#2008). Present for every route that declares `routing`. */
  readonly routing: InstanceRouting | undefined;
  /** The owner's Operate area (#2602). Present for every route that declares `operate`. */
  readonly operate: Operate | undefined;
  /**
   * The instance's own keys (#1189). Absent until the store is open, and on
   * a test's handler that was handed none.
   */
  readonly instanceKeys: InstanceKeys | undefined;
  readonly probes: InstanceProbes | undefined;
  /** Sealed requests' replay record, clock and HPKE port (#1191). Absent on a handler handed none. */
  readonly sealed: Sealed | undefined;
  /** This request arrived inside `POST /v1/sealed`, opened and its signature checked (#1192). */
  readonly sealedRequest: boolean;
  /**
   * The instance's own admin pages called this route in-process, as the
   * owner, on that listener (#2648, ADR 0069 D-2's marker): set by the admin
   * seam (`handler.ts` §`dispatchAsOwner`) and by nothing else — never read
   * from a request. A route that writes the operator log names the channel's
   * source from it (D-8); absent, the caller is the app.
   */
  readonly adminChannel?: AdminChannel;
  /** What the inner route a sealed request names declares of itself, or `undefined` for none (#5129). */
  readonly innerRoute: (
    method: string,
    pathname: string,
  ) => Pick<Route, 'leavesNoTrace' | 'answerBytes'> | undefined;
  /**
   * Dispatch an opened sealed request's INNER request through the same route
   * table (#1191, ADR 0047 D-9): the path matched, the method checked, the
   * inner body held to `config.bodyLimitBytes`, and then every check the
   * route declares, exactly as a plaintext request — except that a route
   * marked {@link Route.sealed} `'only'` is reachable here and nowhere else.
   * `/v1/sealed` itself is never an inner route.
   */
  readonly dispatch: (
    request: Request,
    body: Uint8Array | null,
    client: ClientInfo,
  ) => Promise<Response>;
}

/** Which listener the admin pages that called a route were on (ADR 0069 D-5). */
export type AdminChannel = 'tunnel' | 'loopback';

/**
 * Whether, and how, a route reaches ANOTHER athlete (#83). Required on every
 * route, so a new one cannot be added without saying — and
 * `moderation/choke-point.test.ts` walks the table and holds each to it.
 *
 * - `'own'` — the instance's metadata, or the caller's own account and data.
 * - `{ athlete: name }` — the path's `{name}` segment is another athlete. The
 *   handler asks the choke point (`moderation.ts` §`canSee`) before calling the
 *   route, and answers `not_found` when the caller may not see them: the same
 *   answer as for an athlete who does not exist.
 * - `'moderation'` — the instance's moderators only; anybody else gets
 *   `not_found`, as though the route were not there.
 * - `'owner'` — the athlete holding `OYL_INSTANCE_OWNER_KEY` only (#2602, the
 *   Operate area); anybody else — the DEPUTY included, and a rider awaiting
 *   approval or suspended — gets `not_found`, as though the route were not
 *   there. Asked in the handler, never by the route, as `'moderation'` is.
 *   On an instance that seals nothing (no `OYL_INSTANCE_SECRET_KEY`), such a
 *   route answers `unavailable`, naming the variable, to everybody.
 * - `{ exempt: reason }` — it reaches other athletes, and does not ask the
 *   choke point, for the reason given.
 */
export type Reach =
  'own' | { readonly athlete: string } | 'moderation' | 'owner' | { readonly exempt: string };

export interface Route {
  readonly method: 'GET' | 'POST' | 'DELETE';
  /** The path, with `{name}` for a segment the route reads from `params`. */
  readonly path: string;
  readonly operationId: string;
  readonly summary: string;
  /**
   * Whether this instance has the route at all (#5114), from its settings.
   * Where it says no, the handler leaves the route out of its table, so the
   * path is answered, and logged, byte for byte as one no route has: not
   * `method_not_allowed`, and no preflight. Absent: every instance has it.
   */
  readonly served?: (config: Config) => boolean;
  /**
   * A `HEAD` is answered as the route's `GET` with no body (#5114). Every
   * other path answers a `HEAD` `method_not_allowed`, as it always has.
   */
  readonly head?: true;
  /**
   * The route needs the instance's accounts (#772). An instance handed no
   * identity answers `unavailable` without calling it.
   */
  readonly identity?: true;
  /**
   * The route needs the instance's sync store and blobs (#37). An instance
   * handed none answers `unavailable` without calling it.
   */
  readonly sync?: true;
  /**
   * The route needs the history index (#835, ADR 0040). An instance handed
   * none answers `unavailable` without calling it.
   */
  readonly history?: true;
  /**
   * The route needs riders' rooms (#784, #785): the store and the rooms' own
   * route blobs. An instance handed none answers `unavailable` without calling it.
   */
  readonly rooms?: true;
  /**
   * The route needs analysis jobs (#1095). An instance handed none answers
   * `unavailable` without calling it.
   */
  readonly analysis?: true;
  /**
   * The route needs a rider's hosted settings (#1199). An instance handed
   * none answers `unavailable` without calling it.
   */
  readonly hostedSettings?: true;
  /**
   * The route needs model-chosen bot tactics (#2709, ADR 0071). An instance
   * handed none answers `unavailable` without calling it.
   */
  readonly tactics?: true;
  /**
   * The route shows a side-camera picture to a model (#1106). An instance
   * handed none answers `unavailable` without calling it.
   */
  readonly sidePose?: true;
  /**
   * The route needs published segments and their boards (#68). An instance
   * handed none answers `unavailable` without calling it.
   */
  readonly segments?: true;
  /**
   * The route needs upcoming group rides (#5129). An instance handed none
   * answers `unavailable` without calling it.
   */
  readonly events?: true;
  /**
   * Asked sealed, the route leaves nothing that says who asked, or when
   * (#5129, ADR 0128 D-2.6): the device's *last used* time does not move, the
   * tripwire's row is not renewed, and the replay record is kept in memory
   * and not in the table. ⚠️ **Only for a `GET` that writes nothing**: such a
   * request sent twice reads twice and changes nothing, and its answer opens
   * only for the device that sealed it. `events/events.test.ts` holds every
   * route that declares it to that, by reading every table before and after.
   */
  readonly leavesNoTrace?: true;
  /**
   * Asked sealed, every answer's JSON is made this many bytes with spaces
   * after it, refusals too (#5129), so that the size of what comes back, which
   * whatever carries it can see, does not say which thing was asked for. For a
   * route whose answers differ in length by what they are about. A reader of
   * JSON takes no notice of the spaces. ⚠️ An answer longer than this is sent
   * as it is: the route's own test holds every answer it can give to one size.
   */
  readonly answerBytes?: number;
  /**
   * The route needs the route planner's routing (#2008). An instance handed
   * none answers `unavailable` without calling it.
   */
  readonly routing?: true;
  /**
   * The route needs the owner's Operate area (#2602). An instance handed none
   * answers `unavailable` without calling it.
   */
  readonly operate?: true;
  /** Whether the route reaches another athlete, and how (#83). */
  readonly reaches: Reach;
  /**
   * Whether the instance's own admin pages may call this route in-process,
   * as the owner (#2641, ADR 0069 D-2): `read`, `change` or `never`, and
   * absent is `never` — the admin seam (`handler.ts` §`dispatchAsOwner`)
   * answers a `never` route `not_found` before calling it. ⚠️ **Declared on
   * every `reaches: 'owner'` route**, so a new Operate route cannot be added
   * without saying whether a browser reaches it; `moderation/choke-point.test.ts`
   * holds the table to that. A route that carries a secret in, or whose
   * answer is worth something only because the edge cannot write it, is
   * `never`. It is never read from a request: an HTTP client reaches the
   * route as before, sealed.
   */
  readonly admin?: 'read' | 'change' | 'never';
  /**
   * An athlete awaiting approval (#775) may call this route. Every other
   * session route answers such a caller `registration_pending`.
   */
  readonly admitsPending?: true;
  /**
   * A SUSPENDED athlete may call this route, through the way-out session
   * `POST /v1/auth/leave-session` opens (#898). Every other session route
   * answers such a caller `account_suspended`. ⚠️ Declared on exactly four
   * routes — the account export, the account deletion, since #910 the rider's
   * own statements of reasons (a suspended rider must be able to read why),
   * and since #911 appealing one of them — and
   * `moderation/choke-point.test.ts` walks the table and fails if any other
   * route declares it. ⚠️ **Signing out is not one of them, on purpose**: a
   * way-out session cannot end itself (`DELETE /v1/auth/session` answers it
   * `account_suspended`). It lasts an hour, and erasing the account removes
   * it; a fifth route would widen the one flag that lets a suspended rider
   * past the choke point, for a session that ends on its own (#926's review).
   */
  readonly admitsSuspended?: true;
  /**
   * What the hosted sign-up's hold does to this route (#3910, ADR 0105 D-7).
   * Every non-GET session route says one or the other, and
   * `sync/unconfirmed.test.ts` fails a new one that does not. One that says
   * neither is held by the handler all the same (fail closed).
   *
   * - `'held'`: the route stores rider content, widens who may see or use it,
   *   or spends the operator's money (a model, a room). On an instance whose
   *   sign-up requires usernames — the hosted one — the handler answers it
   *   `account_unconfirmed` while the caller's account has no confirmed
   *   recovery address or no consent to health data (`identity.ts`
   *   §`writesHeld`), unless {@link narrows} says this request only narrows.
   * - `'open'`: the route keeps nothing new of the rider's and spends nothing:
   *   signing in and setting up the account, confirming the address (the way
   *   out of the hold), deletes, the erase, withdrawals, reports and blocks,
   *   moderation and the operator's own settings.
   */
  readonly whileUnconfirmed?: 'held' | 'open';
  /**
   * For a `'held'` route whose request can also only NARROW exposure — a ride
   * made private, a race consent withdrawn, an offer withdrawn (#3910's
   * owner ruling): `true` lets that request through for a held account, so a
   * rider who lost their address (a recovery reset, say) can still pull back
   * what is out there. Read from the parsed body; a body that is not a JSON
   * object is held.
   *
   * The request passes only when its body carries exactly one field, `field`,
   * and `to` says its value narrows (#3988): the handler checks the shape, so
   * a later handler change that reads a second field cannot let
   * `{ visibility: 'private', <a widening field> }` past the hold.
   * `sync/unconfirmed.test.ts` sends such a body to each narrowing route and
   * reads back that it was held and nothing widened.
   */
  readonly narrows?: {
    readonly field: string;
    readonly to: (value: unknown) => boolean;
  };
  /** The route needs a signed-in device: `Authorization: Bearer <session token>`. */
  readonly auth?: 'session';
  /**
   * Whether the route is reached sealed (#1191, #1192, ADR 0047 D-7, D-9).
   *
   * - `'only'`: ONLY inside a sealed request — `POST /v1/sealed` dispatches to
   *   it, and a plaintext request to its path is refused `sealed_required`
   *   before anything else is looked at: no session is read, no body parsed,
   *   nothing run.
   *
   * It holds only on an instance that holds keys
   * ({@link RouteContext.sealsRoutes}): one with no `OYL_INSTANCE_SECRET_KEY`
   * has no sealed routes and answers these in plaintext as before (D-7).
   * `openapi.json` documents the mark as `x-oyl-sealed`, and
   * `sealed/phase-one.ts` and `sealed/phase-two.ts` are the committed lists
   * the table is held to. (#1192's `'new-key'` mark — a key the instance held
   * signing in in plaintext — went with phase 2, #1210.)
   */
  readonly sealed?: 'only';
  /**
   * The largest body this route reads, from the instance's configuration —
   * `config.bodyLimitBytes` unless a route declares its own. Only
   * `/v1/sealed` does: its envelope carries an inner body of the ordinary
   * limit, padded, tagged and base64url-encoded.
   */
  readonly bodyLimit?: (config: Config) => number;
  /** The JSON body the route reads, for the specification. */
  readonly request?: Schema;
  /**
   * The query parameters the route reads from {@link RouteContext.url}, each
   * optional, for the specification and for `by-id-sweep.test.ts` (#4497),
   * which sweeps every one that names an entity as it sweeps a path's. ⚠️
   * Declared on every route whose handler reads the query: the sweep fails a
   * route that reads it without saying.
   */
  readonly query?: Schema;
  /**
   * The form the route reads, `application/x-www-form-urlencoded`, for the
   * specification: a page's form posted by a browser with no script (#907).
   * The route reads it from {@link RouteContext.body} itself.
   */
  readonly form?: Schema;
  /** The error codes this route answers with beyond every route's. */
  readonly errors?: readonly ErrorCode[];
  /**
   * `202 Accepted` in place of `200`, for a route that starts work it does
   * not wait for (#1095). The specification documents the status it names.
   */
  readonly accepted?: true;
  readonly response:
    | { readonly contentType: 'application/json'; readonly schema: Schema }
    | { readonly contentType: 'text/plain' }
    /** A page for a person to read in a browser (#907): `html.ts`. */
    | { readonly contentType: 'text/html' }
    /** Bytes, exactly as they were stored: an original activity file (#35, #776). */
    | { readonly contentType: 'application/octet-stream' }
    /** 204, no body. */
    | { readonly contentType: 'none' }
    /**
     * Server-Sent Events (#1095): `id:`, `event:` and one `data:` line of JSON
     * per event, and a `: hb` comment when the stream is quiet.
     */
    | { readonly contentType: 'text/event-stream'; readonly description: string }
    /**
     * A sealed reply (#1191): a JSON envelope `{ v, nonce, ct }`, or — when the
     * inner route streams — `text/event-stream` whose frames carry `data:` alone.
     */
    | { readonly contentType: 'sealed'; readonly schema: Schema };
  readonly handle: (context: RouteContext) => Response | Promise<Response>;
}

/** A route's query parameters (#4497), for {@link Route.query}: each one optional. */
export function queryOf(properties: Readonly<Record<string, Schema>>): Schema {
  return { type: 'object', properties, required: [], additionalProperties: false };
}

/** `?limit=` and `?cursor=`, which every paged list reads (`pagination.ts`). */
export const PAGE_QUERY: Schema = queryOf({
  limit: { type: 'integer' },
  cursor: { type: 'string' },
});

/** A JSON body, with the media type every JSON body here carries. */
export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': JSON_TYPE } });
}

/** `204 No Content`. */
export function noContent(): Response {
  return new Response(null, { status: 204 });
}
