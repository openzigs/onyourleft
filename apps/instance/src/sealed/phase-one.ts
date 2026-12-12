// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **Phase 1's sealed routes, transcribed from ADR 0047 D-7's table** (#1192).
 *
 * This is the COMMITTED list, written by hand from the ADR, and
 * `sealed/phase-one.test.ts` holds the route table to it — and to phase 2's
 * list beside it, `phase-two.ts` (#1210) — in both directions:
 * a route on this list that the table does not mark, or a route the table
 * marks that is not on this list, is a red build. So unmarking a route (or
 * marking one nobody decided) needs an edit here as well, where a reviewer
 * reads it beside the ADR.
 *
 * `apps/web/src/instance/sealed-routes.test.ts` reads this same list (by a
 * computed `import()`, test code only) and fails if any client module calls
 * one of these paths through the plaintext transport.
 *
 * ## What D-7 names and is not here yet
 *
 * Routes D-7 puts in phase 1 that do not exist in the table yet are born
 * sealed by the issue that adds them, and that issue adds them HERE:
 *
 * - masking push and pull (#1101).
 *
 * #1193's two account-change routes, #1194's `/clear` and full reset, every
 * analysis job route (#1095), and the hosted-model key and hosted-consent
 * routes (#1199 — #1097 built the operator command and no app route, so there
 * was no plaintext key route to remove and no home-network check to lift)
 * were born sealed and are listed below. So was the side camera's picture
 * route (#1106): its row is not in D-7's table as written but in ADR 0050
 * D-2, which is where a reviewer reads it.
 *
 * ## The families
 *
 * Two of D-7's rows are "every route" of a module: every route
 * `moderation/routes.ts` declares with `reaches: 'moderation'`, and every
 * route `sync/routes.ts` declares. They are listed one by one below as well,
 * so the list is a list; {@link SEALED_FAMILIES} is what makes a NEW route in
 * either module red until it is marked and added.
 */

import { SYNC_ROUTES } from '../sync/routes.ts';

/**
 * How a route is sealed: `only`. Phase 1 marked `POST /v1/auth/session`
 * `new-key` — a key the instance held still signed in in plaintext — and
 * phase 2 (#1210) made it `only`, so it is on `phase-two.ts`'s list now.
 */
export type PhaseOneMark = 'only';

export interface PhaseOneRoute {
  readonly method: 'GET' | 'POST' | 'DELETE';
  readonly path: string;
  readonly mark: PhaseOneMark;
  /** The D-7 row it is transcribed from. */
  readonly row: string;
}

/** D-7's row for every job route (#1095). */
const JOB_ROW = 'Each analysis job’s input, every SSE event’s text, the result, resume and cancel';

/** D-7's rows for the key and consent routes (#1199). No shared key is set from the app: the owner withdrew Share mode on 2026-10-09. */
const KEY_ROW = 'A pasted API key, a rider’s own or the shared one set from the app';
const CONSENT_ROW = 'The rider’s recorded hosted consent and the endpoint it names';

/**
 * The row ADR 0071 D-5.6 adds to ADR 0047 D-7's table (#2709): a race state,
 * the moves answered for it, and the consent that lets one be asked.
 */
const TACTICS_ROW =
  'A lap race’s state, the bot moves a model answered, and the rider’s consent to it';

/**
 * The row ADR 0072 D-1.3 adds beside it (#2712): a pacer state, and the line
 * answered. Since #2835 (ADR 0083) the answer is the line alone, and the
 * warm-up, which carries nothing of the rider's, is born sealed beside it.
 */
const PACER_ROW = 'A ride’s pacer state, and the line a model answered for it';

/** The row ADR 0050 D-2 adds to ADR 0047 D-7's table (#1106). */
const PICTURE_ROW = 'A side-camera picture and the model’s answer about it';

/** #2008's row: a rider's waypoints or line, and the roads or heights answered. */
const ROUTING_ROW = 'A route planner’s waypoints or line, and the roads or heights along it';

const only = (method: PhaseOneRoute['method'], path: string, row: string): PhaseOneRoute => ({
  method,
  path,
  mark: 'only',
  row,
});

export const PHASE_ONE_SEALED_ROUTES: readonly PhaseOneRoute[] = [
  // Accounts and keys (#772, #773).
  only('GET', '/v1/account/export', 'The account export'),
  only('DELETE', '/v1/account', 'Deleting the account'),
  only('POST', '/v1/auth/link-codes', 'Minting a link code'),
  only('POST', '/v1/auth/link', 'Linking a device'),
  only('POST', '/v1/auth/recover', 'Recovering'),
  only('POST', '/v1/auth/recover/email', 'Asking for a mailed token'),
  // #3509 (ADR 0105 D-2.2): born sealed.
  only('POST', '/v1/auth/username', 'Choosing a username'),
  // #3974 (ADR 0105 D-4.5): born sealed.
  only('POST', '/v1/auth/health-data-consent', 'Giving the consent to health data'),
  // Registering a new athlete (`POST /v1/auth/session` for a new key) was
  // phase 1's; phase 2 seals every sign-in, so the route is on its list.
  only('POST', '/v1/auth/recovery-email', 'Giving a recovery address'),
  only('POST', '/v1/auth/recovery-email/confirm', 'Confirming a recovery address'),
  // #1194 (ADR 0047 D-8): born sealed.
  only('POST', '/v1/auth/recovery-email/clear', 'Clearing a recovery address'),
  only('POST', '/v1/auth/recovery/reset', 'The full reset'),
  only('POST', '/v1/auth/devices/{publicKey}/revoke', 'Revoking a device key'),
  only('GET', '/v1/auth/devices', 'The device list'),
  // The account-change log (#1193, ADR 0047 D-8): born sealed.
  only('GET', '/v1/auth/account-changes', 'The account-change log'),
  only('POST', '/v1/auth/account-changes/acknowledge', 'Acknowledging the account-change log'),
  // Moderators (#83, #775): every route, reads included.
  only('POST', '/v1/moderation/invites', 'Minting an invite'),
  only('POST', '/v1/moderation/athletes/{athleteId}/suspend', 'Every other moderator action'),
  only('POST', '/v1/moderation/athletes/{athleteId}/unsuspend', 'Every other moderator action'),
  only(
    'POST',
    '/v1/moderation/athletes/{athleteId}/hide-display-name',
    'Every other moderator action',
  ),
  only('POST', '/v1/moderation/registrations/{athleteId}/approve', 'Every other moderator action'),
  only('POST', '/v1/moderation/registrations/{athleteId}/refuse', 'Every other moderator action'),
  only('POST', '/v1/moderation/reports/{reportId}/dismiss', 'Every other moderator action'),
  only(
    'POST',
    '/v1/moderation/rooms/{roomId}/athletes/{athleteId}/remove',
    'Every other moderator action',
  ),
  only('GET', '/v1/moderation/reports', 'Every moderator read'),
  only('GET', '/v1/moderation/registrations', 'Every moderator read'),
  only('GET', '/v1/moderation/suspended', 'Every moderator read'),
  only('GET', '/v1/moderation/log', 'Every moderator read'),
  only('GET', '/v1/moderation/notices', 'Every moderator read'),
  only('GET', '/v1/moderation/appeals', 'Every moderator read'),
  only('GET', '/v1/moderation/record', 'Every moderator read'),
  // #69: the leaderboard integrity log, born sealed with every moderator read.
  only('GET', '/v1/moderation/segment-log', 'Every moderator read'),
  only('POST', '/v1/moderation/items/hide', 'Every other moderator action'),
  only('POST', '/v1/moderation/notices/{noticeId}/steps', 'Every other moderator action'),
  only('POST', '/v1/moderation/appeals/{appealId}/decide', 'Every other moderator action'),
  // The synced history (#37, #38, #776): every route `sync/routes.ts` declares.
  only('GET', '/v1/sync/manifest', 'The synced history'),
  only('GET', '/v1/sync/records/{content}', 'The synced history'),
  only('POST', '/v1/sync/records/{content}/race-consent', 'The synced history'),
  // #68: a ride's visibility here, which a shared leaderboard reads. Born
  // sealed, as every route `sync/routes.ts` declares is.
  only('POST', '/v1/sync/records/{content}/visibility', 'The synced history'),
  // #331: a ride's race offer, and the one ghost read — both declared in
  // `sync/routes.ts`, so born sealed with the rest of it.
  only('POST', '/v1/sync/records/{content}/race-route', 'The synced history'),
  only('GET', '/v1/ghosts/{route}', 'The synced history'),
  only('GET', '/v1/sync/items/{kind}/{key}', 'The synced history'),
  only('POST', '/v1/sync/items/{kind}/{key}', 'The synced history'),
  only('DELETE', '/v1/sync/items/{kind}/{key}', 'The synced history'),
  only('POST', '/v1/sync/records', 'The synced history'),
  only('GET', '/v1/sync/files/{content}', 'The synced history'),
  only('GET', '/v1/activities', 'The synced history'),
  only('GET', '/v1/activities/{content}', 'The synced history'),
  only('GET', '/v1/activities/{content}/streams', 'The synced history'),
  // History search (ADR 0040).
  only('POST', '/v1/history/search', 'History search'),
  // Analysis jobs (#1095, ADR 0046 D-11): born sealed.
  only('POST', '/v1/analysis/jobs', JOB_ROW),
  // #1243: a re-plan's input and its proposal travel as a job's do (ADR 0048 D-10).
  only('POST', '/v1/analysis/replans', JOB_ROW),
  // #2841: the warm-up as a workout ride with re-plans starts names a source, as a re-plan does.
  only('POST', '/v1/analysis/replans/warm', JOB_ROW),
  only('GET', '/v1/analysis/jobs/{jobId}', JOB_ROW),
  only('GET', '/v1/analysis/jobs/{jobId}/events', JOB_ROW),
  only('POST', '/v1/analysis/jobs/{jobId}/cancel', JOB_ROW),
  only('POST', '/v1/analysis/jobs/{jobId}/ack', JOB_ROW),
  // #1741: what a job sent a hosted service — its masked input — travels as the job's input does.
  only('GET', '/v1/analysis/jobs/{jobId}/sent', JOB_ROW),
  // A rider's own hosted key and consent (#1199, ADR 0047 D-13): born sealed.
  only('GET', '/v1/analysis/hosted', `${KEY_ROW}; ${CONSENT_ROW}`),
  only('POST', '/v1/analysis/hosted/key', KEY_ROW),
  only('DELETE', '/v1/analysis/hosted/key', KEY_ROW),
  only('POST', '/v1/analysis/hosted/consent', CONSENT_ROW),
  only('DELETE', '/v1/analysis/hosted/consent', CONSENT_ROW),
  // #1251: the test question goes out on that key, to the endpoint that consent names.
  only('POST', '/v1/analysis/hosted/test', `${KEY_ROW}; ${CONSENT_ROW}`),
  // Model-chosen bot tactics (#2709, ADR 0071 D-5.6): born sealed, with no plaintext twin.
  only('GET', '/v1/analysis/tactics', TACTICS_ROW),
  only('POST', '/v1/analysis/tactics/consent', TACTICS_ROW),
  only('DELETE', '/v1/analysis/tactics/consent', TACTICS_ROW),
  only('POST', '/v1/analysis/tactics/start', TACTICS_ROW),
  only('POST', '/v1/analysis/tactics/decide', TACTICS_ROW),
  only('POST', '/v1/analysis/tactics/end', TACTICS_ROW),
  // The AI pacer (#2712, ADR 0072 D-1.3): the tactics route's twin, born sealed with no plaintext twin.
  only('POST', '/v1/analysis/pacer/decide', PACER_ROW),
  only('POST', '/v1/analysis/pacer/warm', PACER_ROW),
  // A side-camera picture (#1106, ADR 0050 D-2): born sealed, and
  // refused unsealed on an instance with no keys too (`camera/routes.ts`).
  only('POST', '/v1/camera/side-pose', PICTURE_ROW),
  // The route planner's roads and heights (#2008): born sealed, and refused
  // unsealed on an instance with no keys too (`routing/routes.ts`), because
  // a rider's waypoints may be where they live. Not a row of D-7's table as
  // written; #2008 is where a reviewer reads it.
  only('POST', '/v1/routing/route', ROUTING_ROW),
  only('POST', '/v1/routing/heights', ROUTING_ROW),
];

/**
 * The module-wide rows of D-7, as a rule over the table: a route here must be
 * marked `only`, whatever this list says.
 *
 * "The synced history" is MEMBERSHIP of `sync/routes.ts` §`SYNC_ROUTES`, not a
 * path prefix: D-7 says "every route `sync/routes.ts` declares", and that
 * module declares routes outside `/v1/sync/` and `/v1/activities` — the
 * account export and deletion under `/v1/account` — which a prefix rule let
 * escape.
 */
export const SEALED_FAMILIES: readonly {
  readonly row: string;
  readonly covers: (route: {
    readonly method: string;
    readonly path: string;
    readonly reaches: unknown;
  }) => boolean;
}[] = [
  { row: 'Every moderator route', covers: (route) => route.reaches === 'moderation' },
  {
    row: 'The synced history',
    covers: (route) =>
      SYNC_ROUTES.some(
        (declared) => declared.method === route.method && declared.path === route.path,
      ),
  },
];
