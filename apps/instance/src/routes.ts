// SPDX-License-Identifier: AGPL-3.0-or-later

import { HOSTED_ROUTES } from './analysis/hosted-routes.ts';
import { ANALYSIS_ROUTES } from './analysis/routes.ts';
import { TACTICS_ROUTES } from './analysis/tactics-routes.ts';
import { CAMERA_ROUTES } from './camera/routes.ts';
import { MAIL_LINK_ROUTES } from './auth/mail-link-page.ts';
import { IDENTITY_ROUTES } from './auth/routes.ts';
import { INSTANCE_KEY_ROUTES } from './keys/routes.ts';
import type { Config } from './config.ts';
import { errorResponse } from './errors.ts';
import { MODERATION_ROUTES } from './moderation/routes.ts';
import { NOTICE_PAGE_PATH } from './moderation/notices.ts';
import { OPERATE_ROUTES } from './operate/routes.ts';
import { pageResponse } from './html.ts';
import { LEGAL_PAGE_PATH, legalPage } from './legal.ts';
import { TERMS_PAGE_PATH, termsPage } from './terms.ts';
import { BUILT_DOCUMENTS } from './documents/built.ts';
import { documentPage, PROJECT_DOCUMENTS, servedDocuments } from './documents/documents.ts';
import { siteLinks } from './site/links.ts';
import { siteResponse, WELCOME_PATH, type SiteLink } from './site/page.ts';
import { welcomePage } from './site/welcome.ts';
import { SECURITY_TXT_PATH, securityTxt, securityTxtExpired } from './security-txt.ts';
import { assessReadiness } from './readiness.ts';
import { json, type Route, type Schema } from './route-kit.ts';
import { HISTORY_ROUTES } from './history/routes.ts';
import { ROOM_ROUTES } from './rooms/routes.ts';
import { ROUTING_ROUTES } from './routing/routes.ts';
import { SEALED_ROUTES } from './sealed/routes.ts';
import { EVENT_ROUTES } from './events/routes.ts';
import { SEGMENT_ROUTES } from './segments/routes.ts';
import { SYNC_ROUTES } from './sync/routes.ts';

/**
 * The instance's routes, as ONE table the handler dispatches on and the
 * specification is generated from (#36).
 *
 * That is what keeps the specification from drifting: a route cannot be served
 * without an entry here, and an entry here cannot be left out of
 * `openapi.json`, because `openapi.ts` writes the document from this list and
 * `openapi.test.ts` fails when the committed file is not what it writes. What a
 * shared table cannot hold on its own — that a route's body is the shape its
 * entry declares — `openapi.test.ts` holds by calling every route through the
 * real listener and checking the body against the declared schema.
 *
 * The identity routes (#772, #773, #774) are `auth/routes.ts`'s, the
 * moderation routes (#83, #775) `moderation/routes.ts`'s and the sync routes
 * (#37, #38, #776, #35) `sync/routes.ts`'s, appended here, so there is still
 * one table.
 *
 * ## Versioning
 *
 * The five below are the instance's own **metadata** and are not versioned: what
 * is running, what it is called (#777), where its source is, what its API is,
 * and what third-party software it includes. They only ever gain fields. The API a client syncs
 * through lives under `/v1/` from its first route (#776), and a breaking change
 * to it is `/v2/` served beside `/v1/`, never an edit — `docs/architecture.md`
 * §"The instance" records the rule.
 */

export type { Route, RouteContext, Schema } from './route-kit.ts';
export { json } from './route-kit.ts';

const commitSchema: Schema = { type: ['string', 'null'] };

/**
 * One of the project's documents (#4006, `documents/documents.ts`), at the
 * path that table names, as `built.json` holds it: served only by the
 * project's own instance, and `not_found` on every other.
 */
function documentRoute(path: string, operationId: string, summary: string): Route {
  const known = PROJECT_DOCUMENTS.some((each) => each.path === path);
  const document = BUILT_DOCUMENTS.documents[path];
  if (!known || document === undefined) throw new Error(`${path} is not a built document.`);
  return {
    method: 'GET',
    path,
    operationId,
    reaches: 'own',
    summary,
    errors: ['not_found'],
    response: { contentType: 'text/html' },
    handle: ({ config }) =>
      servedDocuments(config).some((each) => each.path === path)
        ? // With the Consumer Health Data page off, the page that does not link to it (#4052).
          siteResponse(
            documentPage(document, config.consumerHealthDataPage === true, siteLinks(config)),
          )
        : errorResponse('not_found'),
  };
}

/**
 * `/legal` or `/terms` as this instance sends it (#5114): in the site's frame
 * and with its headers on the project's hosted instance, and as `html.ts`
 * draws and sends it on every other.
 */
function instancePage(
  config: Config,
  page: (footer?: readonly SiteLink[]) => string,
): Response | Promise<Response> {
  return config.projectDocuments === true
    ? siteResponse(page(siteLinks(config)))
    : pageResponse(page());
}

export const ROUTES: readonly Route[] = [
  {
    method: 'GET',
    path: WELCOME_PATH,
    operationId: 'getWelcomePage',
    reaches: 'own',
    served: (config) => config.projectDocuments === true,
    head: true,
    summary:
      'The welcome page of the project’s own hosted instance (#5114): what On Your Left is, that this address is its server, and where the app and the documents are. Served only by that instance (`OYL_INSTANCE_PROJECT_DOCUMENTS=on`), which answers a `HEAD` here too; on every other this path has no route, and is `not_found`. HTML, with no script, from the settings alone.',
    response: { contentType: 'text/html' },
    handle: ({ config }) => siteResponse(welcomePage(config)),
  },
  {
    method: 'GET',
    path: '/health',
    operationId: 'getHealth',
    reaches: 'own',
    summary: 'Whether the instance is answering, and which build it is.',
    response: {
      contentType: 'application/json',
      schema: {
        type: 'object',
        properties: {
          status: { type: 'string', enum: ['ok'] },
          version: { type: 'string' },
          commit: commitSchema,
        },
        required: ['status', 'version', 'commit'],
        additionalProperties: false,
      },
    },
    handle: ({ version, config }) => json({ status: 'ok', version, commit: config.commit }),
  },
  {
    method: 'GET',
    path: '/instance',
    operationId: 'getInstance',
    reaches: 'own',
    summary:
      'What the operator calls this instance, or null — the name a rider’s app shows once connected (#777) — and the date its terms of service in force took effect, or null for none (#909): a rider’s app tells them when it changes. And whether it takes usernames (#3509): `off`, `on`, or `required` — the hosted sign-up, which asks a new rider for a username, an email address, the 18+ declaration and the consent to health data — so the app asks for them before it signs up.',
    response: {
      contentType: 'application/json',
      schema: {
        type: 'object',
        properties: {
          name: { type: ['string', 'null'] },
          termsVersion: { type: ['string', 'null'] },
          usernames: { type: 'string', enum: ['off', 'on', 'required'] },
        },
        required: ['name', 'termsVersion', 'usernames'],
        additionalProperties: false,
      },
    },
    handle: ({ config }) =>
      json({
        name: config.name,
        termsVersion: config.terms?.version ?? null,
        usernames: config.usernames,
      }),
  },
  {
    method: 'GET',
    path: '/source',
    operationId: 'getSource',
    reaches: 'own',
    summary:
      'Where the exact source of the running build is — the offer AGPL-3.0 §13 requires (ADR 0036 D-6).',
    response: {
      contentType: 'application/json',
      schema: {
        type: 'object',
        properties: {
          url: { type: 'string', format: 'uri' },
          commit: commitSchema,
          licence: { type: 'string', enum: ['AGPL-3.0-or-later'] },
        },
        required: ['url', 'commit', 'licence'],
        additionalProperties: false,
      },
    },
    handle: ({ config }) =>
      json({ url: config.sourceUrl, commit: config.commit, licence: 'AGPL-3.0-or-later' }),
  },
  {
    method: 'GET',
    path: LEGAL_PAGE_PATH,
    operationId: 'getLegalPage',
    reaches: 'own',
    summary:
      'The legal and contact page (#908): the single point of contact and the languages it reads (DSA Arts 11, 12), the notice page, the person accountable (OSA Codes ICU A2), any legal representative (Art. 13), and the documents — all from the operator’s settings. HTML, with no script.',
    response: { contentType: 'text/html' },
    handle: ({ config }) =>
      instancePage(config, (footer) =>
        legalPage({
          legal: config.legal,
          instanceName: config.name,
          sourceUrl: config.sourceUrl,
          noticePath: NOTICE_PAGE_PATH,
          termsPath: config.terms === null ? null : TERMS_PAGE_PATH,
          projectDocuments: servedDocuments(config),
          footer,
        }),
      ),
  },
  {
    method: 'GET',
    path: TERMS_PAGE_PATH,
    operationId: 'getTermsPage',
    reaches: 'own',
    summary:
      'The terms of service this instance publishes (#909), from the operator’s own file, with the date the version in force took effect — or a page saying it publishes none. HTML, with no script.',
    response: { contentType: 'text/html' },
    handle: ({ config }) =>
      instancePage(config, (footer) => termsPage(config.terms, config.name, footer)),
  },
  documentRoute(
    '/privacy',
    'getPrivacyPolicyPage',
    'The project’s privacy policy (#4006), rendered at build time from `docs/privacy-policy.md`. Served only by the project’s own hosted instance (`OYL_INSTANCE_PROJECT_DOCUMENTS=on`); `not_found` on every other. HTML, with no script.',
  ),
  documentRoute(
    '/consumer-health-data',
    'getConsumerHealthDataPage',
    'The hosted instance’s Consumer Health Data page (#4006, #3515), rendered at build time from `docs/hosted/consumer-health-data.md`. Served only by the project’s own hosted instance (`OYL_INSTANCE_PROJECT_DOCUMENTS=on`), and only once its operator also sets `OYL_INSTANCE_CONSUMER_HEALTH_DATA_PAGE=on` after the owner approves the text; `not_found` otherwise. HTML, with no script.',
  ),
  documentRoute(
    '/delete-account',
    'getDeleteAccountPage',
    'How to delete an account (#4006, #906), rendered at build time from `docs/delete-your-account.md`. Served only by the project’s own hosted instance (`OYL_INSTANCE_PROJECT_DOCUMENTS=on`); `not_found` on every other. HTML, with no script.',
  ),
  {
    method: 'GET',
    path: SECURITY_TXT_PATH,
    operationId: 'getSecurityTxt',
    reaches: 'own',
    summary:
      'Where to report a vulnerability in this instance (RFC 9116, #3733): Contact, Expires and Canonical, from the operator’s settings. `not_found` when the operator set none, and from the moment its Expires passes (#3882): an expired file is never served.',
    errors: ['not_found'],
    response: { contentType: 'text/plain' },
    // #3882: the clock on each request, not the start's, so an instance
    // started before the date stops serving the file at it.
    handle: ({ config, log }) =>
      config.securityTxt === null || securityTxtExpired(config.securityTxt, Date.now(), log)
        ? errorResponse('not_found')
        : new Response(securityTxt(config.securityTxt), {
            headers: { 'content-type': 'text/plain; charset=utf-8' },
          }),
  },
  {
    method: 'GET',
    path: '/openapi.json',
    operationId: 'getSpecification',
    reaches: 'own',
    summary: 'This specification.',
    response: {
      contentType: 'application/json',
      schema: { type: 'object', description: 'An OpenAPI 3.1 document.' },
    },
    handle: ({ specification }) => json(specification),
  },
  {
    method: 'GET',
    path: '/licences/third-party.txt',
    operationId: 'getThirdPartyNotices',
    reaches: 'own',
    summary:
      'The licence and notice of every third-party package this instance includes, generated and gated by `check:notices`.',
    response: { contentType: 'text/plain' },
    handle: ({ notices }) =>
      new Response(notices, { headers: { 'content-type': 'text/plain; charset=utf-8' } }),
  },
  {
    method: 'GET',
    path: '/ready',
    operationId: 'getReadiness',
    reaches: 'own',
    summary:
      'Whether riders may be sent here yet: the database answers, its migrations are at head, and every room worker is alive (#791). 503 with the same body when not.',
    response: {
      contentType: 'application/json',
      schema: {
        type: 'object',
        properties: {
          status: { type: 'string', enum: ['ready', 'not_ready'] },
          checks: {
            type: 'object',
            properties: {
              database: { type: 'boolean' },
              migrations: {
                type: 'string',
                enum: ['at-head', 'migrating', 'behind', 'ahead', 'unknown'],
              },
              rooms: { type: 'boolean' },
            },
            required: ['database', 'migrations', 'rooms'],
            additionalProperties: false,
          },
        },
        required: ['status', 'checks'],
        additionalProperties: false,
      },
    },
    handle: async ({ probes }) => {
      const readiness =
        probes === undefined
          ? await assessReadiness({
              database: () => Promise.resolve(false),
              migrations: () => Promise.reject(new Error('no instance')),
              rooms: () => false,
            })
          : await probes.ready();
      return json(
        { status: readiness.ready ? 'ready' : 'not_ready', checks: readiness.checks },
        readiness.ready ? 200 : 503,
      );
    },
  },
  {
    method: 'GET',
    path: '/metrics',
    operationId: 'getMetrics',
    reaches: 'own',
    summary:
      'Rooms, riders, tick lateness and refusals in the Prometheus text format — only when the operator turned it on (OYL_INSTANCE_METRICS), and only for a request carrying the operator’s token as `Authorization: Bearer`; `not_found` otherwise. No label is an athlete, a name, a room or a coordinate.',
    errors: ['not_found'],
    response: { contentType: 'text/plain' },
    handle: async ({ probes, request }) => {
      if (probes?.metrics === undefined) return errorResponse('not_found');
      // A request without the token is told nothing, not even that there is
      // an endpoint: `not_found`, as when the operator has it switched off.
      const document = await probes.metrics(request.headers.get('authorization'));
      if (document === undefined) return errorResponse('not_found');
      return new Response(document, {
        headers: { 'content-type': 'text/plain; charset=utf-8' },
      });
    },
  },
  ...INSTANCE_KEY_ROUTES,
  ...SEALED_ROUTES,
  ...IDENTITY_ROUTES,
  ...MAIL_LINK_ROUTES,
  ...MODERATION_ROUTES,
  ...OPERATE_ROUTES,
  ...SYNC_ROUTES,
  ...SEGMENT_ROUTES,
  // #5129: upcoming group rides, where the operator turned them on.
  ...EVENT_ROUTES,
  ...HISTORY_ROUTES,
  ...ANALYSIS_ROUTES,
  ...HOSTED_ROUTES,
  ...TACTICS_ROUTES,
  ...CAMERA_ROUTES,
  ...ROUTING_ROUTES,
  ...ROOM_ROUTES,
  {
    method: 'POST',
    path: '/v1/rooms/{roomId}/start',
    // #1210: phase 2 of ADR 0047 D-7.
    sealed: 'only',
    operationId: 'startRoom',
    whileUnconfirmed: 'held',
    reaches: {
      exempt:
        'a race’s riders share its countdown, and blocking inside a room is #789’s (ADR 0028 D-6.4)',
    },
    summary:
      'Starts a race’s countdown, for the athlete who made the room, seated and connected in it — the owner’s ruling of 2026-09-30 (a room an operator opened has no creator, and any athlete seated and connected in it may start it). `not_found` for anybody else, and for a race that is not waiting.',
    identity: true,
    auth: 'session',
    errors: ['unauthenticated', 'account_unconfirmed', 'not_found', 'unavailable'],
    response: {
      contentType: 'application/json',
      schema: {
        type: 'object',
        properties: { status: { type: 'string', enum: ['started'] } },
        required: ['status'],
        additionalProperties: false,
      },
    },
    handle: async ({ probes, params, caller }) => {
      if (probes?.startRoom === undefined || caller === undefined) {
        return errorResponse('unavailable');
      }
      const outcome = await probes.startRoom(params.roomId ?? '', caller.athleteId);
      return outcome === 'started' ? json({ status: 'started' }) : errorResponse('not_found');
    },
  },
];
