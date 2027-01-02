// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * **The accessibility gate for the instance's own HTML** (#2645, ADR 0069
 * D-6): every admin page `apps/instance` serves, drawn by the instance's OWN
 * renderers (`apps/instance/src/admin/pages.ts`), parsed into jsdom and held
 * to {@link auditAccessibility}'s rules — the same rules every route of the
 * app is held to — and `/admin/admin.css`'s colour pairs held to
 * `design/contrast.ts`'s thresholds. It is a `.a11y.test.` file, so
 * `pnpm run test:a11y` runs it.
 *
 * ⚠️ **The list of pages is checked against the admin route table**
 * (`admin-routes.ts` §`ADMIN_ROUTES`), not trusted: a page route added there
 * and not here is red. Each later page sub-issue (#2646 onwards) adds its
 * page to {@link PAGES}.
 *
 * `apps/instance` is imported by a computed path, for
 * `testing/operate-instance-testing.ts`'s reason — it is written for Node's
 * type stripping, which `apps/web`'s typecheck does not follow — and a path,
 * not a URL, because under jsdom a URL resolved here is `http:`. The shapes
 * it is used through are written down here.
 */

import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { OperateStatusAnswer } from '@onyourleft/operate-text';
import { beforeAll, describe, expect, it } from 'vitest';

import { AA_LARGE_TEXT_OR_NON_TEXT, AA_TEXT, contrastRatio } from '../design/contrast';
import {
  COLOUR_TOKENS,
  DARK_COLOUR_TOKENS,
  FONT_FAMILY_TOKENS,
  FONT_SIZE_TOKENS,
  SPACE_TOKENS,
} from '../design/tokens';
import {
  SCRIPTED_ANALYSIS,
  SCRIPTED_BACKUPS,
  SCRIPTED_KEYS,
  SCRIPTED_PROBLEMS,
  SCRIPTED_ROOMS,
  SCRIPTED_JOBS,
  SCRIPTED_MODELS,
  SCRIPTED_STATUS,
} from '../instance/testing';
import { codeWithCard, readCodeWithCard } from '../instance/instance-pin';
import { accessibleName, auditAccessibility, formatViolations, tabbableElements } from './audit';

interface ShellView {
  readonly name: string | null;
  readonly path: string;
  readonly strength: 'code' | 'passkey';
  readonly listener: 'tunnel' | 'loopback';
  readonly csrf: string;
  readonly riderPages?: boolean;
}

interface LogEntryAnswer {
  readonly id: unknown;
  readonly at: unknown;
  readonly source: unknown;
  readonly action: unknown;
  readonly detail: unknown;
  readonly outcome: unknown;
}

type LogView =
  | {
      readonly kind: 'page';
      readonly entries: readonly LogEntryAnswer[];
      readonly older: string | null;
      readonly newest: boolean;
    }
  | { readonly kind: 'unreadable' }
  | { readonly kind: 'bad-cursor' };

interface PasskeyView {
  readonly id: string;
  readonly label: string;
  readonly enrolledAt: number;
  readonly lastUsedAt: number | null;
  readonly rpId: string;
  readonly standing: 'other-owner' | 'other-host' | 'unconfirmed' | 'confirmed';
}

interface PasskeysView {
  readonly passkeys: readonly PasskeyView[];
  readonly rpId: string;
  readonly strength: 'code' | 'passkey';
  readonly csrf: string;
  readonly max: number;
  readonly labelLimit: number;
}

/** `apps/instance` §`admin/pages.ts` §`PlainPage` (#5122): drawn there, opaque here. */
type PlainPage = Readonly<Record<string, unknown>>;

/** `apps/instance` §`admin/pages.ts`, as far as it is used here. */
interface AdminPages {
  shellPage(view: ShellView, heading: string, body: string, script?: boolean): string;
  signInPage(
    name: string | null,
    notice: 'code-refused' | 'passkey-refused' | 'enrolled' | null,
  ): string;
  passkeysBody(view: PasskeysView): string;
  plainPage(page: PlainPage, standalone?: boolean): string;
  readonly NOT_SIGNED_IN: PlainPage;
  readonly NOT_OPENED_HERE: PlainPage;
  readonly NOTHING_HERE: PlainPage;
  readonly WRONG_ADDRESS: Readonly<Record<'tunnel' | 'loopback', PlainPage>>;
  readonly NEEDS_PASSKEY_HEADING: string;
  needsPasskeyBody(): string;
  readonly READ_CHECK_HEADING: string;
  readCheckBody(csrf: string, form: boolean): string;
  readCheckRefusedBody(csrf: string): string;
  statusBody(status: OperateStatusAnswer | undefined, now: number): string;
  logBody(view: LogView): string;
  analysisBody(view: AnalysisView): string;
  accountsBody(view: AccountsView): string;
  backupsBody(view: BackupsView): string;
  roomsBody(view: RoomsView): string;
  keysBody(view: KeysView): string;
  cardCodePart(view: CardCodeView): string;
  readonly CARD_CODE_TEXT: Readonly<Record<CardCodeView['purpose'], { readonly label: string }>>;
  problemsBody(view: {
    readonly problems:
      | { readonly since: string; readonly lines: readonly { at: string; line: string }[] }
      | undefined;
  }): string;
}

/** `apps/instance` §`admin/pages.ts` §`CardCodeView` (#2783). */
interface CardCodeView {
  readonly purpose: 'claim' | 'invite';
  readonly card: string;
  readonly code: string;
  readonly expiresAt: string;
}

/** `apps/instance` §`admin/pages.ts` §`KeysView` (#2650). */
interface KeysView {
  readonly keys: unknown;
  readonly card: { readonly card: string; readonly fingerprint: string } | null;
  readonly onServer: boolean;
  /** #2781: the emergency kit offered, on the server machine. */
  readonly kit: boolean;
  readonly strength: 'code' | 'passkey';
  readonly csrf: string;
  readonly notice:
    | { readonly kind: 'rotated'; readonly ok: boolean }
    | { readonly kind: 'busy' }
    | { readonly kind: 'not-rotated' }
    | null;
}

/** `apps/instance` §`admin/pages.ts` §`RoomsView` (#2649). */
interface RoomsView {
  readonly rooms: readonly unknown[] | undefined;
  readonly asks?: boolean;
  readonly strength: 'code' | 'passkey';
  readonly csrf: string;
  readonly notice: { readonly ended: boolean } | null;
}

/** `apps/instance` §`admin/pages.ts` §`BackupsView` (#2647), its records as the route answers them. */
interface BackupsView {
  readonly backups:
    | {
        readonly records: readonly unknown[];
        readonly offBoxSeparate: boolean;
        readonly pendingSince: string | null;
      }
    | undefined;
  readonly strength: 'code' | 'passkey';
  readonly csrf: string;
  readonly notice:
    | { readonly kind: 'asked'; readonly ok: boolean }
    | { readonly kind: 'refused'; readonly sentence: string }
    | { readonly kind: 'not-asked' }
    | null;
  readonly all: boolean;
}

/** `apps/instance` §`admin/pages.ts` §`AccountsView` (#2646). */
interface AccountsView {
  readonly status: OperateStatusAnswer | undefined;
  readonly registrations:
    | readonly {
        readonly athleteId: string;
        readonly displayName: string;
        readonly createdAt: number;
        readonly adultConfirmed: boolean;
      }[]
    | undefined;
  readonly waiting: { readonly total: number; readonly page: number };
  readonly asks?: boolean;
  readonly strength: 'code' | 'passkey';
  readonly csrf: string;
  readonly notice: {
    readonly decision: 'approve' | 'refuse';
    readonly ok: boolean;
    readonly problem: 'reason' | 'not-waiting' | null;
  } | null;
  readonly reasonLimit: number;
}

/** `apps/instance` §`admin/pages.ts` §`AnalysisView`, its reads as the routes answer them. */
interface AnalysisView {
  readonly analysis: unknown;
  readonly models: unknown;
  readonly jobs: unknown;
  readonly strength: 'code' | 'passkey';
  readonly csrf: string;
  readonly notice:
    | { readonly about: 'offers' | 'model' | 'return'; readonly ok: boolean }
    | { readonly about: 'check'; readonly model: string; readonly outcome: string | null }
    | { readonly about: 'address'; readonly ok: boolean; readonly problem: string | null }
    | null;
}

/** `apps/instance` §`admin/admin-routes.ts`, as far as it is used here. */
interface AdminRoutes {
  readonly ADMIN_ROUTES: readonly {
    readonly path: string;
    readonly kind:
      'page' | 'sign-in' | 'sign-in-action' | 'redirect' | 'stylesheet' | 'script' | 'action';
  }[];
}

/** `apps/instance` §`admin/tokens.ts`, as far as it is used here. */
interface AdminTokens {
  readonly ADMIN_COLOURS: Readonly<Record<'light' | 'dark', Readonly<Record<string, string>>>>;
  readonly ADMIN_SPACE: Readonly<Record<string, string>>;
  readonly ADMIN_FONT_SIZE: Readonly<Record<string, string>>;
  readonly ADMIN_FONT_FAMILY: Readonly<Record<string, string>>;
}

/** `apps/instance` §`admin/style.ts`, as far as it is used here. */
interface AdminStyle {
  readonly ADMIN_STYLE: string;
  readonly ADMIN_CONTRAST_PAIRS: readonly {
    readonly where: string;
    readonly foreground: string;
    readonly background: string;
    readonly minimum: 4.5 | 3;
  }[];
}

const ADMIN = join(dirname(fileURLToPath(import.meta.url)), '../../../instance/src/admin');

/** `apps/instance` §`admin/rider-pages.ts` (#5119), as far as it is used here. */
interface RiderPages {
  ridersBody(view: Readonly<Record<string, unknown>>): string;
}

let pages: AdminPages;
/** `apps/instance` §`admin/rider-page.ts` (#5119), as far as it is used here. */
interface OneRiderPage {
  riderBody(view: Readonly<Record<string, unknown>>): string;
  riderClosedBody(id: string): string;
  readonly RIDER_CLOSED_HEADING: string;
}

/** `apps/instance` §`admin/sign-ins-page.ts` (#5122), as far as it is used here. */
interface SignInsPages {
  signInsBody(view: Readonly<Record<string, unknown>>): string;
}

/** `apps/instance` §`admin/rider-changes.ts` (#5119), as far as it is used here. */
interface RiderChanges {
  decideBody(view: Readonly<Record<string, unknown>>): string;
  readonly SUSPEND_HEADING: string;
  readonly LIFT_HEADING: string;
}

/** `apps/instance` §`admin/audit-page.ts` (#5123), as far as it is used here. */
interface AuditPages {
  auditBody(view: Readonly<Record<string, unknown>>): string;
  readonly AUDIT_HEADING: string;
}

let auditPages: AuditPages;
let riderPages: RiderPages;
let signInsPages: SignInsPages;
let riderChanges: RiderChanges;
let oneRiderPage: OneRiderPage;
let routes: AdminRoutes;
let style: AdminStyle;
let tokens: AdminTokens;

beforeAll(async () => {
  auditPages = (await import(/* @vite-ignore */ join(ADMIN, 'audit-page.ts'))) as AuditPages;
  [pages, riderPages, signInsPages, oneRiderPage, riderChanges, routes, style, tokens] =
    (await Promise.all([
      import(/* @vite-ignore */ join(ADMIN, 'pages.ts')),
      import(/* @vite-ignore */ join(ADMIN, 'rider-pages.ts')),
      import(/* @vite-ignore */ join(ADMIN, 'sign-ins-page.ts')),
      import(/* @vite-ignore */ join(ADMIN, 'rider-page.ts')),
      import(/* @vite-ignore */ join(ADMIN, 'rider-changes.ts')),
      import(/* @vite-ignore */ join(ADMIN, 'admin-routes.ts')),
      import(/* @vite-ignore */ join(ADMIN, 'style.ts')),
      import(/* @vite-ignore */ join(ADMIN, 'tokens.ts')),
    ])) as [
      AdminPages,
      RiderPages,
      SignInsPages,
      OneRiderPage,
      RiderChanges,
      AdminRoutes,
      AdminStyle,
      AdminTokens,
    ];
});

const NOW = Date.parse('2026-11-14T21:00:00.000Z');

/** A name that would break the markup if it were not escaped. */
const AWKWARD_NAME = 'Ride <Club> & "friends"';

const shell = (
  path: string,
  name: string | null = null,
  strength: ShellView['strength'] = 'code',
): ShellView => ({
  name,
  path,
  strength,
  listener: 'tunnel',
  csrf: 'a'.repeat(64),
});

const ENTRIES: readonly LogEntryAnswer[] = [
  {
    id: 3,
    at: '2026-11-14T09:30:00.000Z',
    source: 'admin_tunnel',
    action: 'admin_sign_in',
    detail: 'code',
    outcome: 'done',
  },
  // Outside the vocabulary: drawn as "could not be shown".
  {
    id: 2,
    at: '2026-11-14T09:20:00.000Z',
    source: 'cli',
    action: 'migrate',
    detail: 'lat=51507400',
    outcome: 'done',
  },
  {
    id: 1,
    at: '2026-11-14T09:00:00.000Z',
    source: 'cli',
    action: 'migrate',
    detail: 'applied=40',
    outcome: 'done',
  },
];

/** The owner's passkeys in every standing the Passkeys page draws, one with an awkward name. */
const PASSKEYS: readonly PasskeyView[] = [
  {
    id: '0123456789abcdef',
    label: 'Gate <laptop> & "phone"',
    enrolledAt: 1_763_100_000,
    lastUsedAt: 1_763_110_000,
    rpId: 'instance.example',
    standing: 'confirmed',
  },
  {
    id: '1123456789abcdef',
    label: 'Security key',
    enrolledAt: 1_763_100_000,
    lastUsedAt: null,
    rpId: 'instance.example',
    standing: 'unconfirmed',
  },
  {
    id: '2123456789abcdef',
    label: 'Old host',
    enrolledAt: 1_763_000_000,
    lastUsedAt: null,
    rpId: 'old.example',
    standing: 'other-host',
  },
  {
    id: '3123456789abcdef',
    label: 'Old owner',
    enrolledAt: 1_763_000_000,
    lastUsedAt: null,
    rpId: 'instance.example',
    standing: 'other-owner',
  },
];

const passkeysPage = (
  strength: ShellView['strength'],
  passkeys: readonly PasskeyView[],
  name: string | null = null,
): string =>
  pages.shellPage(
    shell('/admin/passkeys', name, strength),
    'Passkeys',
    pages.passkeysBody({
      passkeys,
      rpId: 'instance.example',
      strength,
      csrf: 'a'.repeat(64),
      max: 10,
      labelLimit: 60,
    }),
    true,
  );

/** The pages with a passkey ceremony, which link the one script (and only it). */
const SCRIPTED = new Set([
  '/admin/sign-in',
  '/admin/passkeys',
  '/admin/riders/{id}',
  '/admin/riders/{id}/suspend',
  '/admin/analysis',
  '/admin/accounts',
  '/admin/backups',
  '/admin/rooms',
  '/admin/keys',
]);

/** The keys' state the Keys page draws (#2650), and the card it draws on the server machine only. */
const KEY_STATE = {
  state: SCRIPTED_KEYS.state,
  current: SCRIPTED_KEYS.current,
  olderHeld: SCRIPTED_KEYS.olderHeld,
};
const CARD = { card: SCRIPTED_KEYS.card ?? '', fingerprint: SCRIPTED_KEYS.fingerprint ?? '' };

/** The Keys page (#2650), in a session of `strength`, through the tunnel unless `over` says otherwise. */
const keysPage = (
  strength: ShellView['strength'],
  over: Partial<KeysView> = {},
  name: string | null = null,
): string =>
  pages.shellPage(
    shell('/admin/keys', name, strength),
    'Keys',
    pages.keysBody({
      keys: KEY_STATE,
      card: null,
      onServer: false,
      kit: false,
      strength,
      csrf: 'a'.repeat(64),
      notice: null,
      ...over,
    }),
    true,
  );

/** The Rooms page (#2649), in a session of `strength`, over the scripted rooms. */
const roomsPage = (
  strength: ShellView['strength'],
  over: Partial<RoomsView> = {},
  name: string | null = null,
): string =>
  pages.shellPage(
    shell('/admin/rooms', name, strength),
    'Rooms',
    pages.roomsBody({
      rooms: SCRIPTED_ROOMS,
      strength,
      csrf: 'a'.repeat(64),
      notice: null,
      ...over,
    }),
    true,
  );

/** The scripted records (#2647) with the route's further facts, one with a SHA-256. */
const RECORDS = SCRIPTED_BACKUPS.map((record, index) => ({
  ...record,
  databaseSha256: index === 0 ? 'ab'.repeat(32) : null,
  removed: index === 0 ? 1 : null,
  freeBytes: { backups: 80_000_000_000, offBox: index === 0 ? 900_000_000_000 : null },
}));

/** Thirty records (#2771): more than the page lists until asked for every one. */
const MANY_RECORDS = Array.from({ length: 30 }, (_, index) => ({
  ...RECORDS[index % RECORDS.length]!,
  id: 30 - index,
}));

/** The Backups page (#2647), in a session of `strength`, over the scripted records. */
const backupsPage = (
  strength: ShellView['strength'],
  over: Partial<BackupsView> = {},
  name: string | null = null,
): string =>
  pages.shellPage(
    shell('/admin/backups', name, strength),
    'Backups',
    pages.backupsBody({
      backups: { records: RECORDS, offBoxSeparate: false, pendingSince: null },
      strength,
      csrf: 'a'.repeat(64),
      notice: null,
      all: false,
      ...over,
    }),
    true,
  );

/** Two riders waiting (#2646), one with a name that would break the markup if it were not escaped. */
const WAITING = [
  {
    athleteId: 'a1b2c3d4e5f6',
    displayName: AWKWARD_NAME,
    createdAt: 1_763_100_000,
    adultConfirmed: true,
  },
  {
    athleteId: 'f6e5d4c3b2a1',
    displayName: 'Sam',
    createdAt: 1_763_110_000,
    adultConfirmed: false,
  },
];

/** The Accounts page (#2646), in a session of `strength`, over the scripted status. */
const accountsPage = (
  strength: ShellView['strength'],
  over: Partial<AccountsView> = {},
  name: string | null = null,
): string =>
  pages.shellPage(
    shell('/admin/accounts', name, strength),
    'Accounts',
    pages.accountsBody({
      status: SCRIPTED_STATUS,
      registrations: WAITING,
      waiting: { total: WAITING.length, page: 1 },
      strength,
      csrf: 'a'.repeat(64),
      notice: null,
      reasonLimit: 1000,
      ...over,
    }),
    true,
  );

/** The Riders page (#5119), on the server machine and with its switch on, as it is only there. */
const ridersPage = (
  shown: Readonly<Record<string, unknown>>,
  query: Readonly<Record<string, unknown>> = {},
  name: string | null = null,
): string =>
  pages.shellPage(
    { ...shell('/admin/riders', name, 'passkey'), listener: 'loopback', riderPages: true },
    'Riders',
    riderPages.ridersBody({
      csrf: 'a'.repeat(64),
      query: { state: null, sort: 'newest', search: null, after: null, ...query },
      shown,
    }),
  );
const SCRIPTED_RIDER = {
  id: '0a'.repeat(16),
  displayName: 'Sam',
  state: 'active',
  createdAt: 1_763_110_000,
  joinedBy: 'invitation',
  devices: 2,
  openReports: 1,
  adultConfirmed: true,
};
/** The Sign-ins page (#5122), as the Riders page is. */
const signInsPage = (
  shown: Readonly<Record<string, unknown>>,
  query: Readonly<Record<string, unknown>> = {},
  name: string | null = null,
): string =>
  pages.shellPage(
    { ...shell('/admin/sign-ins', name, 'passkey'), listener: 'loopback', riderPages: true },
    'Sign-ins',
    signInsPages.signInsBody({
      query: {
        from: null,
        until: null,
        kind: null,
        country: null,
        who: null,
        after: null,
        ...query,
      },
      shown,
    }),
  );
const A_SIGN_IN = {
  who: 'riders',
  id: 2,
  at: 1_763_110_000,
  accountId: '0a'.repeat(16),
  displayName: 'Sam',
  kind: 'new_device',
  why: null,
  device: 'android_app',
  country: 'GB',
};
const SIGN_INS_LISTED = {
  kind: 'page',
  readAt: 1_763_120_000,
  kept: true,
  countries: 'newest',
  ridersKept: true,
  signIns: [
    A_SIGN_IN,
    { ...A_SIGN_IN, id: 1, displayName: AWKWARD_NAME, kind: 'refused', why: 'suspended' },
    { who: 'admins', id: 9, at: 1_763_100_000, how: 'passkey', passkeyId: 'a1'.repeat(8) },
    { who: 'admins', id: 8, at: 1_763_090_000, how: 'code', passkeyId: null },
  ],
  total: 54,
  next: { at: 1_763_090_000, who: 'admins', id: 8 },
  failures: [
    { hour: 1_763_110_800, reason: 'bad_signature', count: 1_200 },
    { hour: 1_763_107_200, reason: 'past_limit', count: 1 },
  ],
  failureLines: 60,
};
const NO_SIGN_INS = {
  ...SIGN_INS_LISTED,
  signIns: [],
  total: 0,
  next: null,
  failures: [],
  failureLines: 0,
};
/** One rider's page (#5119), as the list's is. */
const riderPage = (
  record: Readonly<Record<string, unknown>>,
  view: Readonly<Record<string, unknown>>,
  name: string | null = null,
): string => {
  const none = { rows: [], total: 0, older: null };
  return pages.shellPage(
    { ...shell('/admin/riders', name, 'passkey'), listener: 'loopback', riderPages: true },
    'One rider',
    oneRiderPage.riderBody({
      csrf: 'a'.repeat(64),
      readAt: 1_763_110_000,
      addresses: null,
      older: null,
      who: 'rider',
      notice: null,
      inForce: { writeUps: true, tactics: true },
      closing: { closes: 720, warns: 600, hides: 120, closed: '/admin/riders/a/closed', stay: '/' },
      record: {
        rider: { ...SCRIPTED_RIDER, username: null },
        storedBytes: 1_234_567,
        email: { confirmed: 0, waiting: 0 },
        consents: { health: null, earlierHealth: none, writeUpsAt: null, tacticsAt: null },
        devices: none,
        reports: none,
        appeals: none,
        actions: none,
        log: none,
        ...record,
      },
      ...view,
    }),
    true,
  );
};
/** The page to suspend an account, or to lift that (#5119). */
const decidePage = (
  rider: Readonly<Record<string, unknown>>,
  who: 'own' | 'moderator' | 'rider' = 'rider',
  stay: string | null = '/',
): string =>
  pages.shellPage(
    { ...shell('/admin/riders', null, 'passkey'), listener: 'loopback', riderPages: true },
    rider.state === 'suspended' ? riderChanges.LIFT_HEADING : riderChanges.SUSPEND_HEADING,
    riderChanges.decideBody({
      csrf: 'a'.repeat(64),
      rider: { id: 'a', displayName: AWKWARD_NAME, state: 'active', reportId: null, ...rider },
      who,
      closing: { closes: 720, warns: 600, hides: 120, closed: '/admin/riders/a/closed', stay },
    }),
    true,
  );
const TWO_DEVICES = {
  rider: { ...SCRIPTED_RIDER, username: null, devices: 2 },
  devices: {
    rows: ['a', 'b'].map((each) => ({ publicKey: each.repeat(64), addedAt: 1, revokedAt: null })),
    total: 2,
    older: null,
  },
};
const AT = 1_763_110_000;
const BY = { id: 'b', displayName: AWKWARD_NAME };
const RIDER_HISTORY = {
  rider: {
    ...SCRIPTED_RIDER,
    displayName: AWKWARD_NAME,
    username: AWKWARD_NAME,
  },
  email: { confirmed: 1, waiting: 1 },
  consents: {
    health: { version: '2026-12-08', at: AT },
    earlierHealth: { rows: [{ version: null, at: AT, replacedAt: AT }], total: 3, older: 1 },
    writeUpsAt: AT,
    tacticsAt: AT,
  },
  devices: {
    rows: [{ publicKey: 'A'.repeat(43), addedAt: AT, revokedAt: AT }],
    total: 3,
    older: 2,
  },
  reports: {
    rows: [
      { id: 3, at: AT, by: null, roomId: 'room', closed: null },
      {
        id: 2,
        at: AT,
        by: { ...BY, words: { text: AWKWARD_NAME, cut: true } },
        roomId: null,
        closed: { at: AT, by: { id: 'gone', displayName: null }, outcome: 'suspend' },
      },
    ],
    total: 4,
    older: 2,
  },
  appeals: {
    rows: [
      {
        id: 1,
        at: AT,
        about: 5,
        grounds: { text: AWKWARD_NAME, cut: false },
        decided: {
          at: AT,
          outcome: 'upheld',
          answer: { text: AWKWARD_NAME, cut: true },
          sameModerator: true,
        },
      },
    ],
    total: 1,
    older: null,
  },
  actions: {
    rows: [
      {
        id: 5,
        at: AT,
        action: 'suspend',
        by: BY,
        reason: { text: 'x', cut: false },
        reportId: 2,
        roomId: 'room',
      },
    ],
    total: 1,
    older: null,
  },
  log: {
    rows: [
      {
        id: 9,
        at: AT,
        source: 'admin_loopback',
        action: 'rider_opened',
        detail: 'shown=3',
        outcome: 'done',
      },
      { id: 8, at: AT, source: 'x', action: 'x', detail: null, outcome: 'done' },
    ],
    total: 2,
    older: null,
  },
};
const RIDERS_LISTED = {
  kind: 'page',
  readAt: 1_763_110_000,
  riders: [
    SCRIPTED_RIDER,
    { ...SCRIPTED_RIDER, id: 'b', displayName: AWKWARD_NAME, state: 'waiting', joinedBy: null },
    { ...SCRIPTED_RIDER, id: 'c', displayName: '\u202eSam\u200b', state: 'suspended' },
    { ...SCRIPTED_RIDER, id: 'd', state: 'refused', joinedBy: 'open', adultConfirmed: false },
  ],
  total: 54,
  next: 'd',
};

/** The AI backend page (#2648), in a session of `strength`, over the scripted reads. */
const analysisPage = (
  strength: ShellView['strength'],
  over: Partial<AnalysisView> = {},
  name: string | null = null,
): string =>
  pages.shellPage(
    shell('/admin/analysis', name, strength),
    'AI backend',
    pages.analysisBody({
      analysis: SCRIPTED_ANALYSIS,
      models: SCRIPTED_MODELS,
      jobs: SCRIPTED_JOBS,
      strength,
      csrf: 'a'.repeat(64),
      notice: null,
      ...over,
    }),
    true,
  );

/** A model whose name would break the markup if it were not escaped. */
const AWKWARD_MODELS = {
  ...SCRIPTED_MODELS,
  models: [{ ...SCRIPTED_MODELS.models[0]!, name: 'alpha:"14b" <x> & y' }],
};

/** The Audit log page (#5123), as the Riders page is. */
const auditPage = (
  shown: Readonly<Record<string, unknown>>,
  asked: Readonly<Record<string, unknown>> = {},
  name: string | null = null,
): string =>
  pages.shellPage(
    { ...shell('/admin/audit', name, 'passkey'), listener: 'loopback', riderPages: true },
    auditPages.AUDIT_HEADING,
    auditPages.auditBody({
      csrf: 'a'.repeat(64),
      owner: 'owner',
      asked: {
        from: null,
        to: null,
        log: null,
        who: null,
        action: null,
        outcome: null,
        before: null,
        words: null,
        ...asked,
      },
      shown,
    }),
  );
/** One entry of each kind: of each log, with an account that is there and one that is gone, and one not drawn. */
const AUDIT_SHOWN = {
  kind: 'page',
  readAt: 1_763_120_000,
  total: 1234,
  older: { at: 1_763_100_000, log: 'moderation', id: 7 },
  entries: [
    {
      log: 'operator',
      id: 9,
      at: 1_763_110_000,
      by: { id: 'owner', displayName: 'Sam' },
      source: 'admin_loopback',
      action: 'rider_opened',
      outcome: 'done',
      detail: 'shown=1',
      passkeyId: '0123456789abcdef',
      about: { id: '0a'.repeat(16), displayName: AWKWARD_NAME },
      reportId: null,
      roomId: null,
      reason: null,
    },
    {
      log: 'operator',
      id: 8,
      at: 1_763_105_000,
      by: null,
      source: 'cli',
      action: 'not_an_action',
      outcome: 'done',
      detail: null,
      passkeyId: null,
      about: null,
      reportId: null,
      roomId: null,
      reason: null,
    },
    {
      log: 'moderation',
      id: 7,
      at: 1_763_100_000,
      by: { id: 'b'.repeat(32), displayName: 'Ada' },
      source: null,
      action: 'refused_suspend',
      outcome: 'refused',
      detail: null,
      passkeyId: null,
      about: { id: 'c'.repeat(32), displayName: null },
      reportId: 4,
      roomId: 'room-1',
      reason: { text: AWKWARD_NAME, cut: true },
    },
  ],
};

/**
 * Every admin page, by its route, in every state it is drawn in. A page
 * sub-issue adds its route here; the derived test below fails until it does.
 */
const PAGES: Readonly<Record<string, readonly (readonly [string, () => string])[]>> = {
  '/admin/riders': [
    ['the first page', () => ridersPage(RIDERS_LISTED)],
    [
      'the last page, filtered, an awkward name',
      () =>
        ridersPage({ ...RIDERS_LISTED, next: null }, { state: 'active', after: 'a' }, AWKWARD_NAME),
    ],
    ['a search', () => ridersPage(RIDERS_LISTED, { search: AWKWARD_NAME, sort: 'name' })],
    [
      'a search that found nobody',
      () => ridersPage({ ...RIDERS_LISTED, riders: [], total: 0, next: null }, { search: 'x' }),
    ],
    ['nobody yet', () => ridersPage({ ...RIDERS_LISTED, riders: [], total: 0, next: null })],
    ['a next page that is gone', () => ridersPage({ kind: 'gone' }, { after: 'a' })],
    ['unreadable', () => ridersPage({ kind: 'unreadable' })],
  ],
  '/admin/sign-ins': [
    ['the first page', () => signInsPage(SIGN_INS_LISTED)],
    [
      'the last page, filtered, an awkward name',
      () =>
        signInsPage(
          { ...SIGN_INS_LISTED, next: null },
          {
            from: 1_762_992_000,
            until: 1_763_164_800,
            kind: 'renewed',
            country: 'GB',
            who: 'riders',
            after: { at: 1_763_110_000, who: 'riders', id: 4 },
          },
          AWKWARD_NAME,
        ),
    ],
    [
      'nothing yet, with no file of countries',
      () => signInsPage({ ...NO_SIGN_INS, countries: 'none' }),
    ],
    ['nothing that matches', () => signInsPage(NO_SIGN_INS, { country: 'FR' })],
    [
      'riders’ not kept here',
      () => signInsPage({ ...NO_SIGN_INS, kept: false, ridersKept: false, countries: 'none' }),
    ],
    [
      'the records off, and those of before',
      () => signInsPage({ ...SIGN_INS_LISTED, kept: false, countries: 'none' }),
    ],
    [
      'a newer file of countries refused',
      () => signInsPage({ ...SIGN_INS_LISTED, countries: 'older' }),
    ],
    ['unreadable', () => signInsPage({ kind: 'unreadable' })],
    ['read and not shown', () => signInsPage({ kind: 'not-shown' })],
  ],
  '/admin/audit': [
    ['the newest page', () => auditPage(AUDIT_SHOWN)],
    [
      'an older page with every filter, an awkward name',
      () =>
        auditPage(
          AUDIT_SHOWN,
          {
            from: '2025-11-01',
            to: '2025-11-30',
            log: 'operator',
            who: 'owner',
            action: 'rider_opened',
            outcome: 'done',
            before: '5-operator-1',
          },
          AWKWARD_NAME,
        ),
    ],
    ['a search', () => auditPage(AUDIT_SHOWN, { words: AWKWARD_NAME })],
    [
      'nothing that matches',
      () => auditPage({ ...AUDIT_SHOWN, entries: [], total: 0, older: null }, { words: 'x' }),
    ],
    ['nothing yet', () => auditPage({ ...AUDIT_SHOWN, entries: [], total: 0, older: null })],
    [
      'nothing older',
      () => auditPage({ ...AUDIT_SHOWN, entries: [], older: null }, { before: '5-operator-1' }),
    ],
    ['unreadable', () => auditPage({ kind: 'unreadable' })],
    ['read and not shown', () => auditPage({ kind: 'not-shown' })],
  ],
  '/admin/riders/{id}': [
    ['a new account', () => riderPage({}, {})],
    [
      'two devices, after a change was made',
      () => riderPage(TWO_DEVICES, { notice: { ok: true, text: 'The device is revoked.' } }),
    ],
    [
      'two devices, after a change was refused',
      () => riderPage(TWO_DEVICES, { notice: { ok: false, text: 'Nothing was changed.' } }),
    ],
    ['the owner’s own account', () => riderPage(TWO_DEVICES, { who: 'own' })],
    [
      'a moderator’s, suspended',
      () =>
        riderPage({ rider: { ...TWO_DEVICES.rider, state: 'suspended' } }, { who: 'moderator' }),
    ],
    ['a history, with more of each list', () => riderPage(RIDER_HISTORY, {}, AWKWARD_NAME)],
    ['older rows of one list', () => riderPage(RIDER_HISTORY, { older: 'reports' })],
    [
      'consents not in force, more addresses than are ever shown, and about to close',
      () =>
        riderPage(
          { ...RIDER_HISTORY, email: { confirmed: 2, waiting: 19 } },
          {
            inForce: { writeUps: false, tactics: false },
            closing: { closes: 31, warns: 0, hides: 120, closed: '/', stay: null },
          },
        ).replace('<p class="warning" hidden>', '<p class="warning">'),
    ],
    [
      'about to close, with a press to stay',
      () => riderPage({}, {}).replace('<p class="warning" hidden>', '<p class="warning">'),
    ],
    [
      'the email address shown',
      () =>
        riderPage(RIDER_HISTORY, {
          addresses: [
            { address: `"<Club>"@example.org`, confirmed: true },
            { address: 'b@example.org', confirmed: false },
          ],
        }),
    ],
  ],
  '/admin/riders/{id}/suspend': [
    ['to suspend, with an awkward name', () => decidePage({})],
    ['for a report', () => decidePage({ reportId: 3 })],
    ['to lift', () => decidePage({ state: 'suspended' })],
    ['the owner’s own account', () => decidePage({}, 'own')],
    ['a moderator’s', () => decidePage({}, 'moderator')],
    [
      'about to close',
      () => decidePage({}).replace('<p class="warning" hidden>', '<p class="warning">'),
    ],
    [
      'about to close with the sign-in',
      () =>
        decidePage({}, 'rider', null).replace('<p class="warning" hidden>', '<p class="warning">'),
    ],
  ],
  '/admin/riders/{id}/closed': [
    [
      'closed by itself',
      () =>
        pages.shellPage(
          {
            ...shell('/admin/riders', AWKWARD_NAME, 'passkey'),
            listener: 'loopback',
            riderPages: true,
          },
          oneRiderPage.RIDER_CLOSED_HEADING,
          oneRiderPage.riderClosedBody('a'),
        ),
    ],
  ],
  '/admin/sign-in': [
    ['the form', () => pages.signInPage(null, null)],
    ['a code refused, an awkward name', () => pages.signInPage(AWKWARD_NAME, 'code-refused')],
    ['a passkey refused', () => pages.signInPage(null, 'passkey-refused')],
    ['a passkey just added', () => pages.signInPage(null, 'enrolled')],
  ],
  '/admin/passkeys': [
    ['a code session, none yet', () => passkeysPage('code', [])],
    ['a code session, every standing', () => passkeysPage('code', PASSKEYS, AWKWARD_NAME)],
    [
      'a code session, full',
      () =>
        passkeysPage(
          'code',
          Array.from({ length: 10 }, (_, index) => ({
            ...PASSKEYS[1]!,
            id: `${String(index)}`.padStart(16, '0'),
          })),
        ),
    ],
    ['a passkey session, every standing', () => passkeysPage('passkey', PASSKEYS)],
  ],
  '/admin/status': [
    [
      'the rows',
      () =>
        pages.shellPage(shell('/admin/status'), 'Status', pages.statusBody(SCRIPTED_STATUS, NOW)),
    ],
    [
      'not ready, an awkward name',
      () =>
        pages.shellPage(
          shell('/admin/status', AWKWARD_NAME),
          'Status',
          pages.statusBody({ ...SCRIPTED_STATUS, ready: false, commit: null }, NOW),
        ),
    ],
    [
      'unreadable',
      () => pages.shellPage(shell('/admin/status'), 'Status', pages.statusBody(undefined, NOW)),
    ],
  ],
  '/admin/accounts': [
    ['a code session: reads only', () => accountsPage('code')],
    [
      'a passkey session: a decision for each rider, an awkward name',
      () => accountsPage('passkey', {}, AWKWARD_NAME),
    ],
    [
      'approved, nobody left waiting',
      () =>
        accountsPage('passkey', {
          registrations: [],
          notice: { decision: 'approve', ok: true, problem: null },
        }),
    ],
    [
      'a refusal with no reason',
      () =>
        accountsPage('passkey', { notice: { decision: 'refuse', ok: false, problem: 'reason' } }),
    ],
    [
      'nothing readable',
      () => accountsPage('passkey', { status: undefined, registrations: undefined }),
    ],
    [
      'a page in the middle of many who wait',
      () => accountsPage('passkey', { waiting: { total: 250, page: 3 } }),
    ],
    [
      'approved, and the passkey asked for before it shows who waits',
      () =>
        accountsPage('passkey', {
          registrations: undefined,
          asks: true,
          notice: { decision: 'approve', ok: true, problem: null },
        }),
    ],
    [
      'the invite mode, the queue unreadable',
      () =>
        accountsPage('code', {
          status: { ...SCRIPTED_STATUS, registration: 'invite' },
          registrations: undefined,
        }),
    ],
  ],
  '/admin/backups': [
    ['a code session: reads only', () => backupsPage('code')],
    [
      'a passkey session: back up now, an awkward name',
      () => backupsPage('passkey', {}, AWKWARD_NAME),
    ],
    [
      'a request waiting',
      () =>
        backupsPage('passkey', {
          backups: {
            records: RECORDS,
            offBoxSeparate: false,
            pendingSince: '2026-11-14T21:00:00.000Z',
          },
          notice: { kind: 'asked', ok: true },
        }),
    ],
    [
      'a second press refused',
      () =>
        backupsPage('passkey', {
          notice: { kind: 'refused', sentence: 'A backup is already waiting.' },
        }),
    ],
    [
      'nothing recorded yet',
      () =>
        backupsPage('passkey', {
          backups: { records: [], offBoxSeparate: false, pendingSince: null },
        }),
    ],
    ['unreadable', () => backupsPage('passkey', { backups: undefined })],
    [
      'the off-box copy made separately (#5117)',
      () =>
        backupsPage('passkey', {
          backups: {
            records: RECORDS.map((record) => ({ ...record, offBox: 'not-configured' })),
            offBoxSeparate: true,
            pendingSince: null,
          },
        }),
    ],
    [
      'more than 20: the newest, and a link to the rest (#2771)',
      () =>
        backupsPage('passkey', {
          backups: { records: MANY_RECORDS, offBoxSeparate: false, pendingSince: null },
        }),
    ],
    [
      'more than 20: every one (#2771)',
      () =>
        backupsPage('code', {
          backups: { records: MANY_RECORDS, offBoxSeparate: false, pendingSince: null },
          all: true,
        }),
    ],
  ],
  '/admin/rooms': [
    ['a code session: reads only', () => roomsPage('code')],
    [
      'a passkey session: End room for each, an awkward name',
      () =>
        roomsPage(
          'passkey',
          { rooms: [{ ...SCRIPTED_ROOMS[0]!, host: AWKWARD_NAME, riders: [AWKWARD_NAME] }] },
          AWKWARD_NAME,
        ),
    ],
    ['ended', () => roomsPage('passkey', { notice: { ended: true } })],
    ['not ended', () => roomsPage('passkey', { notice: { ended: false } })],
    ['no room open', () => roomsPage('passkey', { rooms: [] })],
    ['unreadable', () => roomsPage('passkey', { rooms: undefined })],
    [
      'ended, and the passkey asked for before it shows the rooms',
      () => roomsPage('passkey', { rooms: undefined, asks: true, notice: { ended: true } }),
    ],
  ],
  '/admin/keys': [
    ['through the tunnel, a code session', () => keysPage('code')],
    [
      'through the tunnel, a passkey session, an awkward name',
      () => keysPage('passkey', {}, AWKWARD_NAME),
    ],
    ['on the server machine: the card', () => keysPage('passkey', { card: CARD, onServer: true })],
    // #2781: the emergency kit's part, offered, in either session, and with none to offer.
    [
      'on the server machine: the emergency kit',
      () => keysPage('passkey', { card: CARD, onServer: true, kit: true }),
    ],
    [
      'on the server machine: the emergency kit, a code session',
      () => keysPage('code', { card: CARD, onServer: true, kit: true }),
    ],
    ['rotated', () => keysPage('passkey', { notice: { kind: 'rotated', ok: true } })],
    ['busy', () => keysPage('passkey', { notice: { kind: 'busy' } })],
    [
      'no keys yet',
      () => keysPage('passkey', { keys: { state: 'no-keys', current: null, olderHeld: 0 } }),
    ],
    ['unreadable', () => keysPage('passkey', { keys: undefined })],
  ],
  '/admin/problems': [
    [
      'three lines, one holding markup',
      () =>
        pages.shellPage(
          shell('/admin/problems'),
          'Recent problems',
          pages.problemsBody({
            problems: {
              since: '2026-11-14T08:00:00.000Z',
              lines: [
                ...SCRIPTED_PROBLEMS.map(({ at, line }) => ({ at, line })),
                {
                  at: '2026-11-14T21:00:00.000Z',
                  line: '{"event":"request","route":"/v1/<script>x</script>","status":500}',
                },
              ],
            },
          }),
        ),
    ],
    [
      'none since the start, an awkward name',
      () =>
        pages.shellPage(
          shell('/admin/problems', AWKWARD_NAME),
          'Recent problems',
          pages.problemsBody({ problems: { since: '2026-11-14T08:00:00.000Z', lines: [] } }),
        ),
    ],
    [
      'unreadable',
      () =>
        pages.shellPage(
          shell('/admin/problems'),
          'Recent problems',
          pages.problemsBody({ problems: undefined }),
        ),
    ],
  ],
  '/admin/analysis': [
    ['a code session: reads only', () => analysisPage('code')],
    ['a passkey session: every form', () => analysisPage('passkey')],
    [
      'a model checked and calling tools, an awkward name',
      () =>
        analysisPage(
          'passkey',
          {
            models: AWKWARD_MODELS,
            notice: { about: 'check', model: 'alpha:"14b" <x> & y', outcome: 'tools-ok' },
          },
          AWKWARD_NAME,
        ),
    ],
    [
      'a check that failed',
      () =>
        analysisPage('passkey', {
          notice: { about: 'check', model: 'beta:32b', outcome: 'no-tool-call' },
        }),
    ],
    [
      'an address refused',
      () =>
        analysisPage('passkey', {
          notice: { about: 'address', ok: false, problem: 'not-local' },
        }),
    ],
    [
      'switches saved, the server unreachable, no jobs',
      () =>
        analysisPage('passkey', {
          notice: { about: 'offers', ok: true },
          models: { state: 'unreachable', version: null, models: [] },
          jobs: { ...SCRIPTED_JOBS, recent: [] },
        }),
    ],
    [
      'nothing readable',
      () => analysisPage('passkey', { analysis: undefined, models: undefined, jobs: undefined }),
    ],
    [
      'the models and jobs unreadable, returned to .env',
      () =>
        analysisPage('passkey', {
          models: undefined,
          jobs: undefined,
          notice: { about: 'return', ok: true },
        }),
    ],
  ],
  '/admin/log': [
    [
      'a page with older',
      () =>
        pages.shellPage(
          shell('/admin/log'),
          'Operator log',
          pages.logBody({ kind: 'page', entries: ENTRIES, older: 'AAAA', newest: true }),
        ),
    ],
    [
      'an older page, the oldest',
      () =>
        pages.shellPage(
          shell('/admin/log'),
          'Operator log',
          pages.logBody({ kind: 'page', entries: ENTRIES, older: null, newest: false }),
        ),
    ],
    [
      'empty',
      () =>
        pages.shellPage(
          shell('/admin/log'),
          'Operator log',
          pages.logBody({ kind: 'page', entries: [], older: null, newest: true }),
        ),
    ],
    [
      'unreadable',
      () =>
        pages.shellPage(shell('/admin/log'), 'Operator log', pages.logBody({ kind: 'unreadable' })),
    ],
    [
      'a cursor refused',
      () =>
        pages.shellPage(shell('/admin/log'), 'Operator log', pages.logBody({ kind: 'bad-cursor' })),
    ],
  ],
};

const parse = (html: string): Document => new DOMParser().parseFromString(html, 'text/html');

describe('the list of admin pages is the admin route table’s (#2645)', () => {
  it('audits every page and sign-in route of ADMIN_ROUTES, and nothing that is not one', () => {
    const served = routes.ADMIN_ROUTES.filter(
      (route) => route.kind === 'page' || route.kind === 'sign-in',
    ).map((route) => route.path);
    expect(Object.keys(PAGES).sort()).toEqual([...served].sort());
  });
});

describe.each(Object.entries(PAGES))('the admin page %s (#2645)', (path, states) => {
  it.each(states)('%s: no accessibility violation', (_state, render) => {
    const violations = auditAccessibility(parse(render()));
    expect(violations, formatViolations(violations)).toEqual([]);
  });

  it.each(states)('%s: one h1, a main, no inline script or style', (_state, render) => {
    const html = render();
    const doc = parse(html);
    expect(doc.querySelectorAll('h1')).toHaveLength(1);
    expect(doc.querySelectorAll('main')).toHaveLength(1);
    expect(doc.documentElement.lang).toBe('en');
    expect(html).not.toMatch(/<style|\sstyle=|\son[a-z]+=/i);
    // The one script, linked on a page with a passkey ceremony and empty; no other.
    const scripts = [...doc.querySelectorAll('script')].map((each) => [
      each.getAttribute('src'),
      each.textContent,
    ]);
    expect(scripts).toEqual(SCRIPTED.has(path) ? [['/admin/passkey.js', '']] : []);
    expect(doc.querySelector('link[rel=stylesheet]')?.getAttribute('href')).toBe(
      '/admin/admin.css',
    );
    expect(doc.body.textContent).not.toContain('<Club>&');
  });

  if (path !== '/admin/sign-in') {
    it.each(states)(
      '%s: by keyboard, the skip link first, then the section links and Sign out',
      (_state, render) => {
        const doc = parse(render());
        const tabbable = tabbableElements(doc);
        const [skip] = tabbable;
        expect(skip?.textContent).toBe('Skip to the page');
        expect(skip?.getAttribute('href')).toBe('#main');
        expect(doc.getElementById('main')?.tagName).toBe('MAIN');
        expect(doc.querySelector('header nav[aria-label]')).not.toBeNull();
        const current = doc.querySelector('nav a[aria-current="page"]');
        // One rider's page stands under the section it is opened from.
        expect(current?.getAttribute('href')).toBe(path.replace(/\/\{id\}.*/, ''));
        expect(tabbable.map((each) => each.textContent)).toContain('Sign out');
        // Every link the shell draws is to a page the route table serves.
        for (const link of doc.querySelectorAll('nav a')) {
          expect(Object.keys(PAGES)).toContain(link.getAttribute('href'));
        }
      },
    );
  }
});

/**
 * The answers in place of a page (#5122, ADR 0130 D-2): no route of their own,
 * so not in {@link PAGES}. The one that asks for the passkey has a ceremony,
 * so it links the one script; the others have none.
 */
const INSTEAD: readonly (readonly [string, boolean, () => string])[] = [
  [
    'a page that needs a confirmed passkey',
    false,
    () =>
      pages.shellPage(
        shell('/admin/status', null, 'code'),
        pages.NEEDS_PASSKEY_HEADING,
        pages.needsPasskeyBody(),
      ),
  ],
  [
    'use your passkey to go on',
    true,
    () =>
      pages.shellPage(
        shell('/admin/status', AWKWARD_NAME, 'passkey'),
        pages.READ_CHECK_HEADING,
        pages.readCheckBody('a'.repeat(64), true),
        true,
      ),
  ],
  [
    'use your passkey to go on, a passkey refused',
    true,
    () =>
      pages.shellPage(
        shell('/admin/status', null, 'passkey'),
        pages.READ_CHECK_HEADING,
        pages.readCheckRefusedBody('a'.repeat(64)),
        true,
      ),
  ],
  ['a form with no session', false, () => pages.plainPage(pages.NOT_SIGNED_IN)],
  ['a page opened from elsewhere', false, () => pages.plainPage(pages.NOT_OPENED_HERE)],
  [
    'another address than the admin listener’s own',
    false,
    () => pages.plainPage(pages.WRONG_ADDRESS.loopback, true),
  ],
  [
    'another address than the main listener’s',
    false,
    () => pages.plainPage(pages.WRONG_ADDRESS.tunnel, true),
  ],
  [
    'a path the admin listener does not have',
    false,
    () => pages.plainPage(pages.NOTHING_HERE, true),
  ],
];

describe.each(INSTEAD)('in place of an admin page: %s (#5122)', (_state, scripted, render) => {
  it('no accessibility violation, with its form as the script shows it and as it is without', () => {
    for (const shown of [false, true]) {
      const doc = parse(render());
      if (shown) {
        // What `passkey.js` does in a browser that has passkeys.
        doc.querySelector('[data-passkey-supported]')?.removeAttribute('hidden');
        doc.querySelector('[data-passkey-unsupported]')?.setAttribute('hidden', '');
      }
      const violations = auditAccessibility(doc);
      expect(violations, formatViolations(violations)).toEqual([]);
      expect(doc.querySelectorAll('h1')).toHaveLength(1);
      // There is always a way on: the form, a link, or a command to run.
      expect(doc.querySelectorAll('main a, main button, main code').length).toBeGreaterThan(0);
    }
  });

  it('no inline script or style, and the one script only where a passkey is asked for', () => {
    const html = render();
    // A page shown where the stylesheet cannot be fetched holds that sheet, and no other style.
    const inline = [...parse(html).querySelectorAll('style')].map((each) => each.textContent);
    const linked = parse(html).querySelectorAll('link[rel=stylesheet]').length;
    expect(inline).toEqual(linked === 1 ? [] : [style.ADMIN_STYLE]);
    expect(html).not.toMatch(/\sstyle=|\son[a-z]+=/i);
    expect(
      [...parse(html).querySelectorAll('script')].map((each) => each.getAttribute('src')),
    ).toEqual(scripted ? ['/admin/passkey.js'] : []);
  });
});

/**
 * A card and a single-use code as one QR (#2783, ADR 0080 D-3, D-7): the part
 * the setup wizard's claim and invite steps draw on the loopback listener,
 * audited in the frame of a page on the server machine. It is not a route of
 * its own, so it is not in {@link PAGES}; #2784's `/setup` pages add their
 * own entries.
 */
describe.each(['claim', 'invite'] as const)(
  'the %s QR, on the server machine (#2783)',
  (purpose) => {
    const CODE = 'k7mq-x3ra-p9tz-wc4e';
    const render = (): string =>
      pages.shellPage(
        { ...shell('/admin/keys', AWKWARD_NAME, 'passkey'), listener: 'loopback' },
        'Keys',
        pages.cardCodePart({
          purpose,
          card: CARD.card,
          code: CODE,
          expiresAt: '2026-11-14T21:10:00.000Z',
        }),
      );

    it('no accessibility violation, and no inline script or style', () => {
      const html = render();
      const violations = auditAccessibility(parse(html));
      expect(violations, formatViolations(violations)).toEqual([]);
      expect(html).not.toMatch(/<style|\sstyle=|\son[a-z]+=|<script/i);
    });

    it('the QR is an image with a name, and the line beside it, as selectable text, is its alternative', () => {
      const doc = parse(render());
      const qr = doc.querySelectorAll('main svg[role="img"]');
      expect(qr).toHaveLength(1);
      const svg = qr[0] as Element;
      expect(accessibleName(svg)).toBe(pages.CARD_CODE_TEXT[purpose].label);
      const describedBy = svg.getAttribute('aria-describedby') ?? '';
      const line = doc.getElementById(describedBy);
      expect(line?.tagName).toBe('CODE');
      expect(line?.closest('svg')).toBeNull();
      // The app's own line, whole: what its paste box and its scanner read back.
      expect(CARD.card.split('#')[1]).toHaveLength(52);
      expect(line?.textContent).toBe(codeWithCard(CARD.card, CODE));
      expect(readCodeWithCard(line?.textContent ?? '')).toEqual({ card: CARD.card, code: CODE });
      expect(line?.textContent?.startsWith('oyl-instance:')).toBe(true);
      // A picture is not a tab stop.
      expect(tabbableElements(doc)).not.toContain(svg);
    });

    it('is drawn black on white, which clears the non-text contrast threshold whatever the theme', () => {
      const svg = parse(render()).querySelector('main svg[role="img"]');
      const paper = svg?.querySelector('rect')?.getAttribute('fill') ?? '';
      const ink = svg?.querySelector('path')?.getAttribute('fill') ?? '';
      expect(contrastRatio(ink, paper)).toBeGreaterThanOrEqual(AA_LARGE_TEXT_OR_NON_TEXT);
      expect([ink, paper]).toEqual(['#000000', '#ffffff']);
    });
  },
);

describe('the Backups page’s Details disclosures (#2771)', () => {
  it('each row’s summary is a tab stop named Details, its facts closed inside it', () => {
    const doc = parse(backupsPage('passkey'));
    const summaries = [...doc.querySelectorAll('tbody tr details > summary')];
    expect(summaries).toHaveLength(RECORDS.length);
    const tabbable = tabbableElements(doc);
    for (const summary of summaries) {
      expect(tabbable).toContain(summary);
      expect(summary.textContent).toBe('Details');
      expect(summary.parentElement?.hasAttribute('open')).toBe(false);
      expect(summary.parentElement?.querySelector('dl')).not.toBeNull();
    }
    // Nothing inside a closed disclosure is reachable before it is opened.
    for (const element of tabbable) {
      expect(element.closest('details') === null || element.tagName === 'SUMMARY').toBe(true);
    }
  });
});

describe('/admin/admin.css draws the app’s own tokens (#2771, ADR 0063)', () => {
  it('every colour it mirrors is the app’s, in both themes', () => {
    const app = { light: COLOUR_TOKENS, dark: DARK_COLOUR_TOKENS } as const;
    for (const theme of ['light', 'dark'] as const) {
      const mirrored = tokens.ADMIN_COLOURS[theme];
      expect(Object.keys(mirrored).length).toBeGreaterThan(20);
      for (const [name, value] of Object.entries(mirrored)) {
        expect(value, `${theme} ${name}`).toBe((app[theme] as Record<string, string>)[name]);
      }
    }
  });

  it('its spacing, type steps and faces are the app’s', () => {
    expect(tokens.ADMIN_SPACE).toEqual(SPACE_TOKENS);
    for (const [step, value] of Object.entries(tokens.ADMIN_FONT_SIZE)) {
      expect(value, step).toBe((FONT_SIZE_TOKENS as Record<string, string>)[step]);
    }
    expect(tokens.ADMIN_FONT_FAMILY).toEqual(FONT_FAMILY_TOKENS);
  });
});

describe('/admin/admin.css meets WCAG 2.2 AA in both schemes (#2645)', () => {
  it('every declared pair clears its threshold', () => {
    expect(style.ADMIN_CONTRAST_PAIRS.length).toBeGreaterThan(10);
    for (const pair of style.ADMIN_CONTRAST_PAIRS) {
      const minimum = pair.minimum === 4.5 ? AA_TEXT : AA_LARGE_TEXT_OR_NON_TEXT;
      const ratio = contrastRatio(pair.foreground, pair.background);
      expect(
        Number(ratio.toFixed(2)),
        `${pair.where}: ${pair.foreground} on ${pair.background} is ${ratio.toFixed(2)}:1`,
      ).toBeGreaterThanOrEqual(minimum);
    }
  });

  it('names no colour the pairs do not hold', () => {
    const named = new Set(
      style.ADMIN_CONTRAST_PAIRS.flatMap((pair) => [pair.foreground, pair.background]),
    );
    const used = [...style.ADMIN_STYLE.matchAll(/#[0-9a-fA-F]{3,8}\b/g)].map(([hex]) => {
      const lower = hex.toLowerCase();
      return lower.length === 4
        ? `#${[...lower.slice(1)].map((digit) => digit + digit).join('')}`
        : lower;
    });
    expect(used.length).toBeGreaterThan(10);
    expect(used.filter((colour) => !named.has(colour))).toEqual([]);
  });
});
