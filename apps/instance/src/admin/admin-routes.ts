// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **The admin route table** (#2645): every path the admin layer answers, the
 * methods it takes, and what it is. `admin.ts` answers from it, the shell's
 * section links are drawn from it, and two tests are DERIVED from it rather
 * than written beside it:
 *
 * - `pages.test.ts` sends every route here every request a browser could, and
 *   holds each answer to `headers.ts` §`ADMIN_HEADERS`, each signed-in page
 *   to the sign-in redirect with no session, and each `POST` to the CSRF
 *   refusals — so a later page cannot opt out by forgetting;
 * - `apps/web/src/a11y/admin-pages.a11y.test.ts` fails when a `page` or
 *   `sign-in` route here is missing from its list of pages to audit.
 *
 * - `every-route.test.ts` asks every route here as every kind of caller, and
 *   holds each to the decision it states itself.
 *
 * ⚠️ Nothing a row says can open its route to somebody with no session: the
 * six that are answered without one are a list in the dispatcher (`admin.ts`
 * §`WITHOUT_SESSION`), not a property here (#5122, ADR 0130 D-2.4).
 *
 * A later page sub-issue (#2646 onwards) adds its row here, and its section
 * to {@link ADMIN_SECTIONS} if it is not there.
 */

/** What a route is. */
export type AdminRouteKind =
  /** HTML the signed-in owner reads, in the shell, under a section link. */
  | 'page'
  /** The sign-in page and its form: the one page with no session. */
  | 'sign-in'
  /**
   * A passkey sign-in ceremony's `POST` (#2642): no session, so no token to
   * carry; held to the `Origin` as the sign-in form is.
   */
  | 'sign-in-action'
  /** A `GET` answered only with a redirect. */
  | 'redirect'
  /** The stylesheet. */
  | 'stylesheet'
  /** The one script, `/admin/passkey.js` (#2642), linked on the pages with a passkey ceremony. */
  | 'script'
  /** A signed-in form's or ceremony's target, `POST` only, carrying the session's token. */
  | 'action';

interface AdminRow {
  /** The path; `{id}` stands for a passkey's or an account's id, as `admin.ts` matches it. */
  readonly path: string;
  readonly methods: readonly ('GET' | 'POST')[];
  readonly kind: AdminRouteKind;
  /**
   * For a form that names riders: the page it is on, which a passkey check
   * goes back to. A page goes back to itself.
   */
  readonly page?: string;
  /**
   * For a form whose change carries an answer of the passkey made for it
   * alone (`gatedChange`): the answer that reading needs is not asked for
   * before it (ADR 0132 D-2), or a page that used the session's 200 riders
   * up would keep its own form from ever being sent. The page it is
   * answered with still needs that answer to show a rider.
   */
  readonly ownAnswer?: true;
  /** A `page`'s link in the shell: one of {@link ADMIN_SECTIONS}. */
  readonly section?: AdminSection;
  /**
   * Served on the loopback listener only (#2781, ADR 0080 D-4): through the
   * tunnel it answers as a path with no route does, so the edge learns not
   * even that it is there.
   */
  readonly loopbackOnly?: true;
  /**
   * A page opened from one of the pages alone, and not by a typed address or
   * a bookmark (#5119, ADR 0132 D-7), as every other page can be.
   */
  readonly fromPagesOnly?: true;
  /**
   * A page a browser goes to by itself, when another has been open too long
   * (ADR 0132 D-7): opening it is no use of the session, whose idle clock
   * goes on.
   */
  readonly byItself?: true;
}

/**
 * Whether what a route answers names a rider (#5122, ADR 0130 D-2.5 to
 * D-2.7): then it is answered only to a session whose passkey the host
 * confirmed, and which answered in it lately. Never optional, so a new route
 * says which it is. A form counts as the page it is answered with.
 *
 * `riderPages` marks one of the pages about riders, or a form of theirs, that
 * `OYL_INSTANCE_ADMIN_RIDER_PAGES` turns on (#5122, ADR 0130 D-2.10). Off, it
 * answers as a path with no route does. On, it is served on the loopback
 * listener only, whether or not the row says `loopbackOnly` too.
 *
 * ⚠️ A route that names riders has to say one of the two: `riderPages`, or
 * `evenSwitchedOff`, for the pages that were there before the switch. The
 * second are a written list in `every-route.test.ts`, each with its reason.
 */
type Naming =
  | { readonly names: 'nobody'; readonly riderPages?: true; readonly evenSwitchedOff?: never }
  | { readonly names: 'riders'; readonly riderPages: true; readonly evenSwitchedOff?: never }
  | { readonly names: 'riders'; readonly riderPages?: never; readonly evenSwitchedOff: true };

export type AdminRoute = AdminRow & Naming;

/** Where a request came in, and whether `OYL_INSTANCE_ADMIN_RIDER_PAGES` is on. */
export interface AdminPlace {
  readonly listener: 'tunnel' | 'loopback';
  readonly riderPages: boolean;
}

/** Whether `route` is there at all, at `place`: if not, it answers as a path with no route does. */
export function isServed(route: AdminRoute, { listener, riderPages }: AdminPlace): boolean {
  if (route.riderPages === true) return riderPages && listener === 'loopback';
  return route.loopbackOnly !== true || listener === 'loopback';
}

/**
 * The admin sections, in the order the shell links them (ADR 0069, the
 * epic #2639). A section whose page is not in {@link ADMIN_ROUTES} yet is not
 * linked.
 */
export const ADMIN_SECTIONS = [
  'Status',
  'Accounts',
  // #5119 (ADR 0130 D-7): linked on the admin listener only, and only with its switch on.
  'Riders',
  // #5122: on the same terms.
  'Sign-ins',
  'Backups',
  'AI backend',
  'Rooms',
  'Keys',
  'Log',
  // #5123 (ADR 0130 D-7): as Riders is, on the admin listener only and with the same switch.
  'Audit log',
  // #2651: beside the operator log, the instance's own recent problem lines.
  'Recent problems',
  'Passkeys',
] as const;

export type AdminSection = (typeof ADMIN_SECTIONS)[number];

export const ADMIN_ROUTES: readonly AdminRoute[] = [
  { path: '/admin', methods: ['GET'], kind: 'redirect', names: 'nobody' },
  { path: '/admin/sign-in', methods: ['GET', 'POST'], kind: 'sign-in', names: 'nobody' },
  {
    path: '/admin/sign-in/passkey-options',
    methods: ['POST'],
    kind: 'sign-in-action',
    names: 'nobody',
  },
  { path: '/admin/sign-in/passkey', methods: ['POST'], kind: 'sign-in-action', names: 'nobody' },
  { path: '/admin/sign-out', methods: ['POST'], kind: 'action', names: 'nobody' },
  { path: '/admin/admin.css', methods: ['GET'], kind: 'stylesheet', names: 'nobody' },
  { path: '/admin/passkey.js', methods: ['GET'], kind: 'script', names: 'nobody' },
  { path: '/admin/status', methods: ['GET'], kind: 'page', names: 'nobody', section: 'Status' },
  {
    path: '/admin/accounts',
    methods: ['GET'],
    kind: 'page',
    names: 'riders',
    evenSwitchedOff: true,
    section: 'Accounts',
  },
  {
    path: '/admin/accounts/approve',
    methods: ['POST'],
    kind: 'action',
    names: 'riders',
    evenSwitchedOff: true,
    page: '/admin/accounts',
    ownAnswer: true,
  },
  {
    path: '/admin/accounts/refuse',
    methods: ['POST'],
    kind: 'action',
    names: 'riders',
    evenSwitchedOff: true,
    page: '/admin/accounts',
    ownAnswer: true,
  },
  // #5119 (ADR 0130 D-7): the list, and a search in it, whose words are in the form and never in an address.
  {
    path: '/admin/riders',
    methods: ['GET'],
    kind: 'page',
    names: 'riders',
    section: 'Riders',
    loopbackOnly: true,
    riderPages: true,
  },
  {
    path: '/admin/riders/search',
    methods: ['POST'],
    kind: 'action',
    names: 'riders',
    page: '/admin/riders',
    loopbackOnly: true,
    riderPages: true,
  },
  // #5119: one rider, and their email address, which is in the answer to its form alone.
  {
    path: '/admin/riders/{id}',
    methods: ['GET'],
    kind: 'page',
    names: 'riders',
    loopbackOnly: true,
    riderPages: true,
    fromPagesOnly: true,
  },
  {
    path: '/admin/riders/{id}/email',
    methods: ['POST'],
    kind: 'action',
    names: 'riders',
    page: '/admin/riders/{id}',
    loopbackOnly: true,
    riderPages: true,
  },
  // #5119: the page of its own that suspends one rider's account, or lifts that, and its form.
  {
    path: '/admin/riders/{id}/suspend',
    methods: ['GET', 'POST'],
    kind: 'page',
    names: 'riders',
    loopbackOnly: true,
    riderPages: true,
    fromPagesOnly: true,
  },
  {
    path: '/admin/riders/{id}/unsuspend',
    methods: ['POST'],
    kind: 'action',
    names: 'riders',
    page: '/admin/riders/{id}/suspend',
    loopbackOnly: true,
    riderPages: true,
  },
  // #5119: the two changes made from the rider's own page.
  {
    path: '/admin/riders/{id}/end-sessions',
    methods: ['POST'],
    kind: 'action',
    names: 'riders',
    page: '/admin/riders/{id}',
    loopbackOnly: true,
    riderPages: true,
  },
  {
    path: '/admin/riders/{id}/revoke-device',
    methods: ['POST'],
    kind: 'action',
    names: 'riders',
    page: '/admin/riders/{id}',
    loopbackOnly: true,
    riderPages: true,
  },
  // #5119: where one rider's page goes when it closes by itself. It reads nobody.
  {
    path: '/admin/riders/{id}/closed',
    methods: ['GET'],
    kind: 'page',
    names: 'nobody',
    loopbackOnly: true,
    riderPages: true,
    fromPagesOnly: true,
    byItself: true,
  },
  // #5122 (ADR 0130 D-7): the filter is in its address, and never an account.
  {
    path: '/admin/sign-ins',
    methods: ['GET'],
    kind: 'page',
    names: 'riders',
    section: 'Sign-ins',
    loopbackOnly: true,
    riderPages: true,
  },
  // #5123 (ADR 0130 D-7): both logs as one list, and its filters and search, which change nothing.
  {
    path: '/admin/audit',
    methods: ['GET'],
    kind: 'page',
    names: 'riders',
    section: 'Audit log',
    loopbackOnly: true,
    riderPages: true,
  },
  {
    path: '/admin/audit/search',
    methods: ['POST'],
    kind: 'action',
    names: 'riders',
    page: '/admin/audit',
    loopbackOnly: true,
    riderPages: true,
  },
  // #2647: the page, and its one change, "back up now", posted to the page's own address.
  {
    path: '/admin/backups',
    methods: ['GET', 'POST'],
    kind: 'page',
    names: 'nobody',
    section: 'Backups',
  },
  {
    path: '/admin/analysis',
    methods: ['GET'],
    kind: 'page',
    names: 'nobody',
    section: 'AI backend',
  },
  // #2649: the page, and ending a room, the room named by a form field.
  {
    path: '/admin/rooms',
    methods: ['GET'],
    kind: 'page',
    names: 'riders',
    evenSwitchedOff: true,
    section: 'Rooms',
  },
  {
    path: '/admin/rooms/end',
    methods: ['POST'],
    kind: 'action',
    names: 'riders',
    evenSwitchedOff: true,
    page: '/admin/rooms',
    ownAnswer: true,
  },
  // #2650: the page — the card on the loopback listener only — and rotating the encryption key.
  { path: '/admin/keys', methods: ['GET'], kind: 'page', names: 'nobody', section: 'Keys' },
  { path: '/admin/keys/rotate', methods: ['POST'], kind: 'action', names: 'nobody' },
  // #2781 (ADR 0080 D-4): the emergency kit, downloaded behind a fresh step-up, on the server machine only.
  {
    path: '/admin/keys/emergency-kit',
    methods: ['POST'],
    kind: 'action',
    names: 'nobody',
    loopbackOnly: true,
  },
  { path: '/admin/analysis/offer', methods: ['POST'], kind: 'action', names: 'nobody' },
  { path: '/admin/analysis/check', methods: ['POST'], kind: 'action', names: 'nobody' },
  { path: '/admin/analysis/model', methods: ['POST'], kind: 'action', names: 'nobody' },
  { path: '/admin/analysis/address', methods: ['POST'], kind: 'action', names: 'nobody' },
  { path: '/admin/analysis/clear', methods: ['POST'], kind: 'action', names: 'nobody' },
  {
    path: '/admin/log',
    methods: ['GET'],
    kind: 'page',
    names: 'riders',
    evenSwitchedOff: true,
    section: 'Log',
  },
  {
    path: '/admin/problems',
    methods: ['GET'],
    kind: 'page',
    names: 'nobody',
    section: 'Recent problems',
  },
  { path: '/admin/passkeys', methods: ['GET'], kind: 'page', names: 'nobody', section: 'Passkeys' },
  { path: '/admin/passkeys/options', methods: ['POST'], kind: 'action', names: 'nobody' },
  { path: '/admin/passkeys/add', methods: ['POST'], kind: 'action', names: 'nobody' },
  { path: '/admin/passkeys/{id}/revoke', methods: ['POST'], kind: 'action', names: 'nobody' },
  { path: '/admin/step-up', methods: ['POST'], kind: 'action', names: 'nobody' },
  // #5122 (ADR 0130 D-6): the passkey check a page that names a rider asks for. It names no page.
  { path: '/admin/read-check/options', methods: ['POST'], kind: 'action', names: 'nobody' },
  { path: '/admin/read-check', methods: ['POST'], kind: 'action', names: 'nobody' },
];

/** The page a sign-in lands on, and `/admin` sends a signed-in browser to. */
export const ADMIN_LANDING = '/admin/status';

/** The shell's section links: the page of each section served at `place`, in {@link ADMIN_SECTIONS}' order. */
export function sectionLinks(place: AdminPlace): readonly {
  readonly section: AdminSection;
  readonly path: string;
}[] {
  return ADMIN_SECTIONS.flatMap((section) => {
    const route = ADMIN_ROUTES.find(
      (each) => each.kind === 'page' && each.section === section && isServed(each, place),
    );
    return route === undefined ? [] : [{ section, path: route.path }];
  });
}
