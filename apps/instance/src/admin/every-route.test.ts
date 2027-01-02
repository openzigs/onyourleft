// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **Every admin route, asked by every kind of caller, on every listener**
 * (#5122, ADR 0130 D-2, "The test that holds it").
 *
 * The routes are read from the routers' own tables, `ADMIN_ROUTES`,
 * `SETUP_ROUTES` and `ROUTES`, never listed here. What IS written here is a
 * decision for each: {@link DECISIONS} says what a route is, and
 * {@link NO_SESSION} is this test's own copy of the six that answer without a
 * session. A route added to `ADMIN_ROUTES` with no decision is a red test, and
 * so is a decision for a route that is gone. A row of `SETUP_ROUTES` needs no
 * decision here: each is asked on the hosted main listener and inside a sealed
 * request.
 *
 * A WRONG decision is a red test too. What can be asked of the instance is:
 * which passkey check each form takes, whether the change is then made,
 * and whether an answer holds a planted rider, each compared with what the
 * decision says.
 *
 * ⚠️ What this file cannot see: a route under neither `/admin` nor `/setup`
 * in a table of its own, and a path put together from parts. The source is
 * read for every such path written out, wherever in a string it stands, and
 * for every pattern that matches one.
 *
 * An answer is compared whole, its status, headers and body. Every caller with
 * no live admin session gets, byte for byte, what nobody gets.
 *
 * {@link LIMITED} is the signed-in callers ADR 0130 D-2.5 to D-2.8 allow
 * less: a one-time code's session, a passkey the host has not confirmed, one
 * that last answered too long ago, and a page opened from somewhere else.
 *
 * **It runs twice** (ADR 0130 D-2.10): here with
 * `OYL_INSTANCE_ADMIN_RIDER_PAGES` off, and with it on from
 * `every-route-rider-pages-on.test.ts`, which imports this file.
 *
 * The hosted main listener over real TCP, with the VPS file's own settings, is
 * `main-listener-instance.test.ts`'s.
 */

import { readdirSync, readFileSync } from 'node:fs';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { sha256Hex } from '../auth/crypto.ts';
import { TEST_ADMIN_HOST } from '../auth/identity-testing.ts';
import type { Caller } from '../auth/identity.ts';
import { createHandler, type Handler } from '../handler.ts';
import { testConfig } from '../instance-testing.ts';
import {
  codeOf,
  startModerationWorld,
  TEST_STATEMENT,
  type ModerationWorld,
  type Rider,
} from '../moderation/moderation-testing.ts';
import { roomShortCode } from '../operate/operate.ts';
import { fakeRoomRouter } from '../operate/rooms-testing.ts';
import { adminCode, adminPasskeysRevoke } from '../operator/commands.ts';
import { json, type ClientInfo, type Route } from '../route-kit.ts';
import { ROUTES } from '../routes.ts';
import { madeRoom } from '../rooms/rooms-testing.ts';
import { sealedCall, sealedHandlerCall } from '../sealed/sealed-testing.ts';
import { isSetupPath, SETUP_ROUTES } from '../setup/setup-routes.ts';
import { openDatabase } from '../store/node-sqlite.ts';
import type { OperatorLogEntry } from '../store/sql-store.ts';
import {
  ADMIN_COOKIE,
  ADMIN_FORM_LIMIT_BYTES,
  ADMIN_IDLE_SECONDS,
  ADMIN_LIFETIME_SECONDS,
  isAdminPath,
  LOOPBACK_COOKIE,
  WITHOUT_SESSION,
  type Admin,
  type AdminSeam,
} from './admin.ts';
import { ADMIN_ROUTES } from './admin-routes.ts';
import {
  adminBrowser,
  cookieOf,
  csrfOnPage,
  passkeySessionOn,
  steppedUpForm,
  type AdminBrowser,
  type AdminRequestOptions,
  type PasskeySession,
} from './admin-testing.ts';
import { ADMIN_HEADERS } from './headers.ts';
import * as riderRoutes from './rider-routes.ts';
import { ADMIN_CHANGES, type AdminChange } from './step-up.ts';

/** The six routes answered with no session, and no others (ADR 0130 D-2.4): this test's own copy. */
const NO_SESSION: readonly string[] = [
  'GET /admin/sign-in',
  'POST /admin/sign-in',
  'POST /admin/sign-in/passkey-options',
  'POST /admin/sign-in/passkey',
  'GET /admin/admin.css',
  'GET /admin/passkey.js',
];

/** Whether this run has the pages about riders switched on. */
export const RIDER_PAGES_ON = (globalThis as { riderPagesOn?: true }).riderPagesOn === true;

/** What `OYL_INSTANCE_ADMIN_RIDER_PAGES` covers: this test's own copy. */
const RIDER_PAGES: readonly string[] = [
  'GET /admin/riders',
  'POST /admin/riders/search',
  'GET /admin/riders/{id}',
  'POST /admin/riders/{id}/email',
  'GET /admin/riders/{id}/suspend',
  'POST /admin/riders/{id}/suspend',
  'POST /admin/riders/{id}/unsuspend',
  'POST /admin/riders/{id}/end-sessions',
  'POST /admin/riders/{id}/revoke-device',
  'GET /admin/riders/{id}/closed',
  'GET /admin/sign-ins',
  'GET /admin/audit',
  'POST /admin/audit/search',
];
/** The changes those of them make, by name. */
const RIDER_CHANGES: readonly AdminChange[] = [
  'rider_email',
  'rider_suspend',
  'rider_unsuspend',
  'rider_end_sessions',
  'rider_revoke_device',
];
/** The one of them that reads nobody: where one rider's page goes when it closes by itself (ADR 0132 D-7). */
const CLOSED = 'GET /admin/riders/{id}/closed';

/** The pages a typed address or a bookmark does not open (ADR 0132 D-7): this test's own copy. */
const FROM_PAGES_ONLY: readonly string[] = [
  'GET /admin/riders/{id}',
  'GET /admin/riders/{id}/suspend',
  'GET /admin/riders/{id}/closed',
];

/** The key of a rider's second device, which nobody has. */
const SECOND_DEVICE = 'b'.repeat(64);

/**
 * What names riders and is served with the switch off, on both listeners, and
 * why: this test's own copy. All six were there before the switch, and each
 * asks for a confirmed passkey that answered lately. ⚠️ A new page about
 * riders goes behind the switch, not on this list.
 */
const EVEN_SWITCHED_OFF: Readonly<Record<string, string>> = {
  'GET /admin/accounts': 'the riders who wait for approval, by the name they gave',
  'POST /admin/accounts/approve': 'a form on Accounts, answered with that page',
  'POST /admin/accounts/refuse': 'a form on Accounts, answered with that page',
  'GET /admin/rooms': 'the open rooms, by their host’s name',
  'POST /admin/rooms/end': 'a form on Rooms, answered with that page',
  'GET /admin/log':
    'the operator log, which ADR 0130 D-6 counts among them and which shows no rider today',
};

/** A well-formed passkey id nobody holds. */
const NO_PASSKEY = '0123456789abcdef';

type Decision =
  /** One of {@link NO_SESSION}. */
  | { readonly is: 'open' }
  /** `/admin` itself: a signed-in browser is sent to Status. */
  | { readonly is: 'redirect' }
  /** A signed-in page, and whether it names a rider (ADR 0130 D-6). */
  | { readonly is: 'page'; readonly namesARider: boolean }
  /** A signed-in form or ceremony that needs the session and its token, and no step-up. */
  | { readonly is: 'action' }
  /** A form that reads riders and changes nothing: no passkey check of its own, one entry in the log. */
  | { readonly is: 'search' }
  /**
   * A change, which needs a fresh passkey check made for `action`; and whether
   * the page it is answered with names a rider.
   */
  | { readonly is: 'change'; readonly action: AdminChange; readonly namesARider: boolean };

type Samples = Readonly<Record<AdminChange, Readonly<Record<string, string>>>>;
/** Each change's form, whole but for the passkey check: what it names is there for nobody. */
const SAMPLES: Samples = {
  passkey_revoke: { id: NO_PASSKEY },
  analysis_offer: { offer: 'local', on: 'on' },
  analysis_check: { model: 'a-model' },
  analysis_model: { localModel: 'a-model' },
  analysis_address: { localUrl: 'http://127.0.0.1:11434/v1' },
  analysis_clear: {},
  registration_approve: { athleteId: 'waiting', reason: 'Known to the club' },
  registration_refuse: { athleteId: 'waiting', reason: 'Not known to the club' },
  rider_email: { athleteId: 'nobody' },
  rider_suspend: {
    athleteId: 'nobody',
    reportId: '',
    reason: 'Abuse',
    facts: 'Shouted at other riders',
    decidedOn: 'own_initiative',
    legalGround: '',
    termsGround: 'The rule about other riders',
    conflict: 'no',
  },
  rider_unsuspend: { athleteId: 'nobody', reason: 'It is over' },
  rider_end_sessions: { athleteId: 'nobody', why: 'rider_asked' },
  rider_revoke_device: { athleteId: 'nobody', deviceKey: 'a'.repeat(64), why: 'device_lost' },
  backup_now: {},
  room_end: { roomId: 'room', reason: 'stuck', confirm: 'code' },
  key_rotate: { confirm: 'rotate' },
  emergency_kit: {},
};

/**
 * What every form that is no change is sent, beside the session's token: words that find
 * {@link HOST_NAME}, or on the Audit log the entry of a decision about them, and that no answer can be mistaken for a rider by. So a form that
 * reads riders shows them here, whatever its row and its decision say of it.
 */
const FINDS = { words: 'Hosting' };

/** What each admin route is. ⚠️ A new route is red until somebody decides here. */
const DECISIONS: Readonly<Record<string, Decision>> = {
  'GET /admin': { is: 'redirect' },
  'GET /admin/sign-in': { is: 'open' },
  'POST /admin/sign-in': { is: 'open' },
  'POST /admin/sign-in/passkey-options': { is: 'open' },
  'POST /admin/sign-in/passkey': { is: 'open' },
  'GET /admin/admin.css': { is: 'open' },
  'GET /admin/passkey.js': { is: 'open' },
  'POST /admin/sign-out': { is: 'action' },
  'GET /admin/status': { is: 'page', namesARider: false },
  'GET /admin/accounts': { is: 'page', namesARider: true },
  'POST /admin/accounts/approve': {
    is: 'change',
    action: 'registration_approve',
    namesARider: true,
  },
  'POST /admin/accounts/refuse': { is: 'change', action: 'registration_refuse', namesARider: true },
  'GET /admin/riders': { is: 'page', namesARider: true },
  'POST /admin/riders/search': { is: 'search' },
  'GET /admin/sign-ins': { is: 'page', namesARider: true },
  'GET /admin/riders/{id}': { is: 'page', namesARider: true },
  'POST /admin/riders/{id}/email': { is: 'change', action: 'rider_email', namesARider: true },
  'GET /admin/riders/{id}/suspend': { is: 'page', namesARider: true },
  'POST /admin/riders/{id}/suspend': { is: 'change', action: 'rider_suspend', namesARider: true },
  'POST /admin/riders/{id}/unsuspend': {
    is: 'change',
    action: 'rider_unsuspend',
    namesARider: true,
  },
  'POST /admin/riders/{id}/end-sessions': {
    is: 'change',
    action: 'rider_end_sessions',
    namesARider: true,
  },
  'POST /admin/riders/{id}/revoke-device': {
    is: 'change',
    action: 'rider_revoke_device',
    namesARider: true,
  },
  [CLOSED]: { is: 'page', namesARider: false },
  'GET /admin/audit': { is: 'page', namesARider: true },
  'POST /admin/audit/search': { is: 'search' },
  'GET /admin/backups': { is: 'page', namesARider: false },
  'POST /admin/backups': { is: 'change', action: 'backup_now', namesARider: false },
  'GET /admin/analysis': { is: 'page', namesARider: false },
  'POST /admin/analysis/offer': { is: 'change', action: 'analysis_offer', namesARider: false },
  'POST /admin/analysis/check': { is: 'change', action: 'analysis_check', namesARider: false },
  'POST /admin/analysis/model': { is: 'change', action: 'analysis_model', namesARider: false },
  'POST /admin/analysis/address': { is: 'change', action: 'analysis_address', namesARider: false },
  'POST /admin/analysis/clear': { is: 'change', action: 'analysis_clear', namesARider: false },
  'GET /admin/rooms': { is: 'page', namesARider: true },
  'POST /admin/rooms/end': { is: 'change', action: 'room_end', namesARider: true },
  'GET /admin/keys': { is: 'page', namesARider: false },
  'POST /admin/keys/rotate': { is: 'change', action: 'key_rotate', namesARider: false },
  'POST /admin/keys/emergency-kit': { is: 'change', action: 'emergency_kit', namesARider: false },
  'GET /admin/log': { is: 'page', namesARider: true },
  'GET /admin/problems': { is: 'page', namesARider: false },
  'GET /admin/passkeys': { is: 'page', namesARider: false },
  'POST /admin/passkeys/options': { is: 'action' },
  'POST /admin/passkeys/add': { is: 'action' },
  'POST /admin/passkeys/{id}/revoke': {
    is: 'change',
    action: 'passkey_revoke',
    namesARider: false,
  },
  'POST /admin/step-up': { is: 'action' },
  // ADR 0130 D-6: the passkey check a page that names a rider asks for.
  'POST /admin/read-check/options': { is: 'action' },
  'POST /admin/read-check': { is: 'action' },
};

/** Whether the page a route answers with names a rider: this test's own word on it. */
const namesARider = ({ decision }: Asked): boolean =>
  decision.is === 'search' ||
  ((decision.is === 'page' || decision.is === 'change') && decision.namesARider);

/** The routes served on the admin listener only (ADR 0080 D-4): this test's own copy, too. */
const ADMIN_LISTENER_ONLY: readonly string[] = [...RIDER_PAGES, 'POST /admin/keys/emergency-kit'];

/** A page that ADR 0130 D-6 counts among those that name a rider, and that shows none today. */
const NAMES_NONE_YET: readonly string[] = ['GET /admin/log'];

interface Asked {
  readonly key: string;
  readonly method: 'GET' | 'POST';
  readonly path: string;
  readonly decision: Decision;
}

const filled = (path: string): string => path.replace('{id}', NO_PASSKEY);
const KEYS = ADMIN_ROUTES.flatMap((route) =>
  route.methods.map((method) => ({ key: `${method} ${route.path}`, method, path: route.path })),
);
const ASKED: readonly Asked[] = KEYS.flatMap(({ key, method, path }) => {
  const decision = DECISIONS[key];
  return decision === undefined ? [] : [{ key, method, path: filled(path), decision }];
});

describe('every admin route has a decision (#5122, ADR 0130 D-2)', () => {
  it('this file asks with the pages about riders switched off, and the one that imports it with them on', () => {
    const ran = expect.getState().testPath ?? '';
    expect(ran).toMatch(/every-route(-rider-pages-on)?\.test\.ts$/);
    expect(RIDER_PAGES_ON).toBe(ran.endsWith('-rider-pages-on.test.ts'));
  });

  it('a change that does not wait for the answer reading needs is one of three', () => {
    const own = ADMIN_ROUTES.filter((route) => route.ownAnswer === true).map(({ path }) => path);
    expect(own).toEqual(['/admin/accounts/approve', '/admin/accounts/refuse', '/admin/rooms/end']);
    for (const path of own) expect(DECISIONS[`POST ${path}`]?.is, path).toBe('change');
  });

  it('and every decision a route: one added to the router’s table with none is refused here', () => {
    expect(KEYS.map(({ key }) => key).sort()).toEqual(Object.keys(DECISIONS).sort());
  });

  it('six are answered with no session, and they are the six named', () => {
    const open = ASKED.filter(({ decision }) => decision.is === 'open').map(({ key }) => key);
    expect(open).toHaveLength(6);
    expect([...open].sort()).toEqual([...NO_SESSION].sort());
  });

  it('the dispatcher’s own list of them is the same six (ADR 0130 D-2.4)', () => {
    expect([...WITHOUT_SESSION].sort()).toEqual([...NO_SESSION].sort());
  });

  it('the router’s table says of each what this test does: whether it names a rider', () => {
    for (const route of ASKED) {
      const row = ADMIN_ROUTES.find(({ path }) => filled(path) === route.path);
      expect(row?.names, route.key).toBe(namesARider(route) ? 'riders' : 'nobody');
    }
    expect(ASKED.filter(namesARider).map(({ key }) => key)).toHaveLength(18);
  });

  it('those behind OYL_INSTANCE_ADMIN_RIDER_PAGES are the ones named, each on the admin listener only (ADR 0130 D-2.1, D-2.10)', () => {
    const behind = ADMIN_ROUTES.filter((route) => route.riderPages === true);
    expect(
      behind.flatMap((route) => route.methods.map((method) => `${method} ${route.path}`)),
    ).toEqual(RIDER_PAGES);
    for (const route of behind) {
      const names = `GET ${route.path}` === CLOSED ? 'nobody' : 'riders';
      expect([route.loopbackOnly, route.names], route.path).toEqual([true, names]);
    }
    // Only the page nobody presses for may be opened without the session being used by it.
    expect(
      ADMIN_ROUTES.filter((route) => route.byItself === true).map(({ path }) => `GET ${path}`),
    ).toEqual([CLOSED]);
    expect(
      ADMIN_ROUTES.filter((route) => route.fromPagesOnly === true).map(({ path }) => `GET ${path}`),
    ).toEqual(FROM_PAGES_ONLY);
  });

  it('and every other that names riders is on the written list of those served without it, and on no more (ADR 0130 D-2.10)', () => {
    const keysOf = (rows: typeof ADMIN_ROUTES): string[] =>
      rows.flatMap((route) => route.methods.map((method) => `${method} ${route.path}`)).sort();
    const listed = Object.keys(EVEN_SWITCHED_OFF).sort();
    // By the mark's absence, which is what the dispatcher asks, and not by what a row says instead.
    const unmarked = ADMIN_ROUTES.filter(
      ({ names, riderPages }) => names === 'riders' && riderPages !== true,
    );
    expect(keysOf(unmarked)).toEqual(listed);
    expect(keysOf(ADMIN_ROUTES.filter((route) => route.evenSwitchedOff === true))).toEqual(listed);
  });

  it('those served on the admin listener only are the ones named', () => {
    expect(
      ADMIN_ROUTES.filter((route) => route.loopbackOnly === true).flatMap((route) =>
        route.methods.map((method) => `${method} ${route.path}`),
      ),
    ).toEqual(ADMIN_LISTENER_ONLY);
  });

  it('the public table holds no admin or setup path, and marks what the admin pages may reach', () => {
    for (const route of ROUTES) {
      expect(isAdminPath(route.path) || isSetupPath(route.path), route.path).toBe(false);
      // Nothing the admin pages reach is a route anybody else is answered by.
      if (route.admin !== undefined && route.admin !== 'never') {
        expect(['owner', 'moderation'], route.operationId).toContain(route.reaches);
        expect(route.sealed, route.operationId).toBe('only');
      }
    }
  });
});

/** What the source writes that is no row: a prefix to compare with, or a link one word completes. */
const PREFIXES: readonly string[] = [
  'admin/admin.ts: /admin/',
  // Approve or refuse, the two rows under it.
  'admin/pages.ts: /admin/accounts/{id}',
  'setup/setup-routes.ts: /setup/',
  // Each of the wizard's steps.
  'setup/setup-routes.ts: /setup/{id}',
  'setup/setup.ts: /setup/',
];
/** The patterns that match an admin or a setup path. */
const PATTERNS: readonly string[] = [
  String.raw`admin/admin.ts: /^\/admin\/passkeys\/([^/]+)\/revoke$/`,
  String.raw`admin/admin.ts: /^\/admin\/riders\/([^/]+)(?:\/(email|suspend|unsuspend|end-sessions|revoke-device|closed))?$/`,
  // What a log line may say the setup's address is: the log matches no request.
  String.raw`log.ts: /^http:\/\/localhost:[0-9]{1,5}\/setup$/`,
  String.raw`log.ts: /^http:\/\/localhost:[0-9]{1,5}\/setup$/`,
];

describe('no admin or setup path is served outside the tables this file reads (#5122)', () => {
  const root = new URL('../', import.meta.url);
  /** Each source file of the instance, its comments left out: whole lines, as this repository writes them. */
  const sources = readdirSync(root, { recursive: true, encoding: 'utf8' })
    .filter((name) => name.endsWith('.ts') && !/(\.test|testing)\.ts$/.test(name))
    .map((name) => ({
      name,
      text: readFileSync(new URL(name, root), 'utf8').replace(/^\s*(\/\*\*?|\*|\/\/).*$/gm, ''),
    }));

  it('every one written out in the source is a row of one of them', () => {
    const rows = new Set([...ADMIN_ROUTES, ...SETUP_ROUTES].map(({ path }) => path));
    const written = sources.flatMap(({ name, text }) =>
      [
        // Wherever it stands in a string, whatever is before the slash; an import's path has a dot there.
        ...text.matchAll(
          /(?<!\.)\/(?:admin|setup)(?:\/(?:\$\{[^}]*\}|[^'"`?#\s$<>\\)])*)?(?![\w-])/gi,
        ),
      ].map(([path]) => ({ name, path: path.replace(/\$\{[^}]*\}/g, '{id}') })),
    );
    // The control: the paths the dispatchers and the pages write are found.
    expect(written.length).toBeGreaterThan(80);
    // `isAdminPath`, `isSetupPath` and the wizard's own steps ask for the prefix alone.
    const others = written.filter(({ path }) => !rows.has(path));
    expect([...new Set(others.map(({ name, path }) => `${name}: ${path}`))].sort()).toEqual(
      PREFIXES,
    );
  });

  it('and two patterns match a request for such a path: the ones for a passkey’s id and an account’s', () => {
    const patterns = sources.flatMap(({ name, text }) =>
      [
        ...text.matchAll(
          /\/(?:\[(?:[^\]\n\\]|\\.)*\]|[^/\n\\[]|\\.)*\\\/(?:admin|setup)(?:\[(?:[^\]\n\\]|\\.)*\]|[^/\n\\[]|\\.)*\//gi,
        ),
      ].map(([pattern]) => `${name}: ${pattern}`),
    );
    expect(patterns.sort()).toEqual(PATTERNS);
  });
});

const PORT = 8788;
const PENDING_NAME = 'Pending Marked-Rider';
const HOST_NAME = 'Hosting Marked-Rider';

/** An answer, whole; a challenge is random, so what it is does not count, only that there is one. */
interface Whole {
  readonly status: number;
  readonly headers: readonly (readonly [string, string])[];
  readonly body: string;
}
async function whole(response: Response): Promise<Whole> {
  return {
    status: response.status,
    headers: [...response.headers.entries()],
    body: (await response.text()).replace(/"challenge":"[A-Za-z0-9_-]{43}"/, '"challenge":"…"'),
  };
}

type Where = 'loopback' | 'tunnel';
const WHERE: readonly Where[] = ['loopback', 'tunnel'];
const cookieName = (where: Where): string =>
  where === 'loopback' ? LOOPBACK_COOKIE : ADMIN_COOKIE;

/** The sessions of one listener, by who holds them: each a cookie's token. */
interface Sessions {
  readonly ended: string;
  readonly lapsed: string;
  readonly over: string;
  readonly revoked: string;
  readonly code: string;
  readonly unconfirmed: string;
  /** A confirmed passkey's, last answered more than 15 minutes ago. */
  readonly stale: string;
  /** A confirmed passkey's, just now. */
  readonly fresh: string;
}

interface Population {
  readonly world: ModerationWorld;
  readonly rider: Rider;
  readonly pending: Rider;
  readonly suspended: Rider;
  /** Who is suspended, let back in, signed out and has a device revoked, by the last tests alone. */
  readonly changed: Rider;
  /** The suspended rider's own session, which reaches their export and nothing here. */
  readonly wayOut: string;
  readonly browser: Readonly<Record<Where, AdminBrowser>>;
  readonly sessions: Readonly<Record<Where, Sessions>>;
  /** The owner’s own fresh session, and the authenticator it was opened with. */
  readonly owner: Readonly<Record<Where, PasskeySession>>;
  /** A live session of another instance's admin pages. */
  readonly elsewhere: string;
}

const MANY = { limit: 100_000, windowMs: 60_000 };

let everybody: Population;
beforeAll(async () => {
  const router = fakeRoomRouter();
  const world = await startModerationWorld({
    admin: {
      loopbackPort: PORT,
      riderPages: RIDER_PAGES_ON,
      limits: { perAddress: MANY, overall: MANY, stepUpPerSession: MANY, readsPerSession: MANY },
      kitSecrets: [
        { variable: 'OYL_INSTANCE_SECRET_KEY', file: 'secret-key', text: 'k', generated: false },
      ],
    },
    // #5122: a rider's sign-in is there to be named on the Sign-ins page.
    signInRecords: {},
    registration: 'approval',
    config: { registration: 'approval' },
    operateRooms: router,
    unsynced: true,
  });
  const now = (): Date => new Date(world.clock.ms);
  const paths = { database: world.path, blobs: `${world.path}.blobs` };
  const approve = async (rider: Rider, reason = 'Known to the club'): Promise<void> => {
    const done = await world.as(
      world.owner,
      'POST',
      `/v1/moderation/registrations/${rider.athleteId}/approve`,
      { reason },
    );
    expect(done.status).toBe(200);
  };
  const rider = await world.rider(HOST_NAME);
  await approve(rider, 'Hosting for the club');
  const suspended = await world.rider('Suspended Marked-Rider');
  await approve(suspended);
  expect(
    (
      await world.as(
        world.owner,
        'POST',
        `/v1/moderation/athletes/${suspended.athleteId}/suspend`,
        { reason: 'Abuse', statement: TEST_STATEMENT },
      )
    ).status,
  ).toBe(200);
  const changed = await world.rider('Changed Marked-Rider');
  await approve(changed);
  const pending = await world.rider(PENDING_NAME);
  const room = await madeRoom(world, rider.token, { kind: 'group' });
  router.held.push({ roomId: room.roomId, phase: 'running', athleteIds: [rider.athleteId] });

  const browser = {
    loopback: adminBrowser(world.instance.handler, { loopback: PORT }),
    tunnel: adminBrowser(world.instance.handler),
  };
  const codeSession = async (where: Where): Promise<string> => {
    const { code } = await adminCode(paths, now);
    const answer = await browser[where].send('POST', '/admin/sign-in', { form: { code } });
    return cookieOf(answer, cookieName(where)) ?? '';
  };
  const withAuthenticator = (where: Where, confirm: boolean): Promise<PasskeySession> =>
    passkeySessionOn(browser[where], paths, now, { confirm });
  const passkeySession = async (where: Where, confirm: boolean): Promise<string> =>
    (await withAuthenticator(where, confirm)).token;
  const minutes = (count: number): void => {
    world.clock.ms += count * 60_000;
  };
  const onBoth = async <T>(make: (where: Where) => Promise<T>): Promise<Record<Where, T>> => ({
    loopback: await make('loopback'),
    tunnel: await make('tunnel'),
  });

  const stale = await onBoth((where) => passkeySession(where, true));
  // Used all along, so it lives; its passkey has not answered since it was opened.
  for (const later of [9, 9]) {
    minutes(later);
    for (const where of WHERE) {
      const page = await browser[where].send('GET', '/admin/status', { cookie: stale[where] });
      expect(page.status).toBe(200);
    }
  }
  const ended = await onBoth(async (where) => {
    const token = await codeSession(where);
    const csrf = await csrfOnPage(browser[where], token, '/admin/status');
    const out = await browser[where].send('POST', '/admin/sign-out', {
      cookie: token,
      form: { csrf },
    });
    expect(out.status).toBe(303);
    return token;
  });
  const revoked = await onBoth(async (where) => {
    const token = await passkeySession(where, true);
    const newest = (await world.freshRead((store) => store.listAdminPasskeys())).at(-1);
    expect(newest?.listener).toBe(where);
    await adminPasskeysRevoke(paths, newest?.id ?? '', now);
    return token;
  });
  const unconfirmed = await onBoth((where) => passkeySession(where, false));
  const owner = await onBoth((where) => withAuthenticator(where, true));
  const code = await onBoth(codeSession);
  // Opened first and only then set back in the file: opening a session clears those that are
  // over, so one left to lapse would be gone before the check of its times was asked anything.
  const lapsed = await onBoth(codeSession);
  const over = await onBoth(codeSession);
  const database = openDatabase(world.path);
  try {
    for (const [tokens, column, seconds] of [
      [lapsed, 'last_seen_at', ADMIN_IDLE_SECONDS],
      [over, 'expires_at', ADMIN_LIFETIME_SECONDS],
    ] as const) {
      for (const token of Object.values(tokens)) {
        const { changes } = database
          .prepare(`update admin_session set ${column} = ${column} - ? where token_sha256 = ?`)
          .run(seconds, await sha256Hex(token));
        expect(Number(changes)).toBe(1);
      }
    }
  } finally {
    database.close();
  }

  const other = await startModerationWorld({ admin: { loopbackPort: PORT }, unsynced: true });
  let elsewhere: string;
  try {
    const minted = await adminCode(
      { database: other.path, blobs: `${other.path}.blobs` },
      () => new Date(other.clock.ms),
    );
    const answer = await adminBrowser(other.instance.handler, { loopback: PORT }).send(
      'POST',
      '/admin/sign-in',
      { form: { code: minted.code } },
    );
    elsewhere = cookieOf(answer, LOOPBACK_COOKIE) ?? '';
  } finally {
    await other.close();
  }
  // Last, so that no minute passes on it: a way-out session is short.
  const leave = await world.call('POST', '/v1/auth/leave-session', {
    body: await suspended.device.statement(await world.nonceFor(suspended.device)),
  });
  expect(leave.status).toBe(200);

  const of = (where: Where): Sessions => ({
    ended: ended[where],
    lapsed: lapsed[where],
    over: over[where],
    revoked: revoked[where],
    code: code[where],
    unconfirmed: unconfirmed[where],
    stale: stale[where],
    fresh: owner[where].token,
  });
  everybody = {
    world,
    rider,
    pending,
    suspended,
    changed,
    wayOut: (leave.body as { sessionToken: string }).sessionToken,
    browser,
    sessions: { loopback: of('loopback'), tunnel: of('tunnel') },
    owner,
    elsewhere,
  };
  for (const token of [
    elsewhere,
    ...WHERE.flatMap((where) => Object.values<string>({ ...of(where) })),
  ]) {
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
  }
});
afterAll(() => everybody.world.close());

/**
 * `run`, and every admin session put back as it was before it: a refusal may
 * end the session it was sent, and the next route is asked with it too.
 */
async function keepingSessions<T>(run: () => Promise<T>): Promise<T> {
  const tables = ['admin_session', 'admin_passkey_session'] as const;
  const database = openDatabase(everybody.world.path);
  try {
    const held = tables.map(
      (table) => database.prepare(`select * from ${table}`).all() as Record<string, string>[],
    );
    const answer = await run();
    for (const [index, table] of tables.entries()) {
      for (const row of held[index] ?? []) {
        const names = Object.keys(row);
        database
          .prepare(
            `insert or ignore into ${table} (${names.join(', ')}) values (${names.map(() => '?').join(', ')})`,
          )
          .run(...Object.values(row));
      }
    }
    return answer;
  } finally {
    database.close();
  }
}

/** Every row of every table but the sessions and challenges themselves: what a refusal must not change. */
function everythingKept(): string {
  const database = openDatabase(everybody.world.path);
  try {
    const tables = (
      database.prepare(`select name from sqlite_master where type = 'table'`).all() as {
        name: string;
      }[]
    )
      .map(({ name }) => name)
      .filter(
        (name) => !/^(sqlite_|admin_session$|admin_passkey_session$|admin_challenge$)/.test(name),
      );
    expect(tables).toEqual(expect.arrayContaining(['operator_log', 'athlete', 'admin_passkey']));
    return JSON.stringify(
      tables.map((name) => [name, database.prepare(`select * from "${name}"`).all()]),
      (_key, value: unknown) =>
        typeof value === 'bigint'
          ? String(value)
          : value instanceof Uint8Array
            ? Buffer.from(value).toString('hex')
            : value,
    );
  } finally {
    database.close();
  }
}

/** Nothing an answer to somebody else may hold: a rider's name or account. */
function namesNobody(text: string, what: string): void {
  expect(text, what).not.toContain('Marked-Rider');
  for (const { athleteId } of [everybody.rider, everybody.pending, everybody.suspended]) {
    expect(text, what).not.toContain(athleteId);
  }
}

/**
 * A page's text, without the one link back to the rider in the address it was itself asked at:
 * from the page a rider's page closes to, and from a form of it that is refused.
 */
const beyondItsAddress = (key: string, text: string): string =>
  key === CLOSED || (key.startsWith('POST /admin/riders/{id}/') && RIDER_PAGES.includes(key))
    ? text.replace(
        new RegExp(
          `<a (class="action" )?href="/admin/riders/${everybody.rider.athleteId}"( class="action")?>(Open|Go back to) that rider’s page( again)?</a>`,
        ),
        '',
      )
    : text;

/** Callers with no live admin session on the listener they ask: what each sends. */
const NOT_SIGNED_IN: Readonly<Record<string, (where: Where) => AdminRequestOptions>> = {
  'a rider, by their API token': () => bearer(everybody.rider.token),
  'a suspended rider, by their own session': () => bearer(everybody.wayOut),
  'the deputy, by their API token': () => bearer(everybody.world.deputy.token),
  'the owner, by their API token': () => bearer(everybody.world.owner.token),
  'a rider’s API token sent as the cookie': () => ({ cookie: everybody.rider.token }),
  'a session that was signed out': (where) => ({ cookie: everybody.sessions[where].ended }),
  'a session past its idle time': (where) => ({ cookie: everybody.sessions[where].lapsed }),
  'a session past its two hours': (where) => ({ cookie: everybody.sessions[where].over }),
  'a session whose passkey was revoked': (where) => ({ cookie: everybody.sessions[where].revoked }),
  'the other listener’s live session, under this one’s cookie': (where) => ({
    cookie: everybody.sessions[where === 'loopback' ? 'tunnel' : 'loopback'].fresh,
  }),
  'the other listener’s live session, under its own cookie': (where) => {
    const there = where === 'loopback' ? 'tunnel' : 'loopback';
    return cookies(`${cookieName(there)}=${everybody.sessions[there].fresh}`);
  },
  'another instance’s live session': () => ({ cookie: everybody.elsewhere }),
  'a cookie nobody issued': () => ({ cookie: 'A'.repeat(43) }),
  'a cookie that is no token': () => ({ cookie: 'not a token' }),
  // Another local server can set a cookie for `localhost`, and WebKit sends it here too.
  'the cookie’s name twice, the live session first': (where) =>
    cookies(
      `${cookieName(where)}=${everybody.sessions[where].fresh}; ${cookieName(where)}=${'A'.repeat(43)}`,
    ),
  'the cookie’s name twice, the live session last': (where) =>
    cookies(
      `${cookieName(where)}=; other=1; ${cookieName(where)}=${everybody.sessions[where].fresh}`,
    ),
};
const bearer = (token: string): AdminRequestOptions => ({
  headers: { authorization: `Bearer ${token}` },
});
const cookies = (value: string): AdminRequestOptions => ({ headers: { cookie: value } });

/** The path of a route about one rider names one who is there: {@link filled} did not know them yet. */
const aboutTheRider = (path: string): string =>
  path.replace(`/admin/riders/${NO_PASSKEY}`, `/admin/riders/${everybody.rider.athleteId}`);

/** When each session's passkey last answered; or, given that, each put back to it. */
function answersOf(back?: readonly Record<string, string>[]): readonly Record<string, string>[] {
  const database = openDatabase(everybody.world.path);
  try {
    const put = database.prepare(
      'update admin_session set passkey_answered_at = ? where token_sha256 = ?',
    );
    for (const row of back ?? []) put.run(row.passkey_answered_at ?? null, row.token_sha256 ?? '');
    return database
      .prepare('select token_sha256, passkey_answered_at from admin_session')
      .all() as Record<string, string>[];
  } finally {
    database.close();
  }
}

/** One route, as `options` asks it: a form with no token for a `POST`. */
const ask = async (
  where: Where,
  { method, path }: { readonly method: string; readonly path: string },
  options: AdminRequestOptions = {},
): Promise<Response> => {
  // The page a rider's page closes to takes the session's answer away (ADR 0132 D-7), and the next
  // route is asked with the session too.
  const before = path.endsWith('/closed') ? answersOf() : undefined;
  const answer = await everybody.browser[where].send(method, aboutTheRider(path), {
    ...(method === 'POST' ? { form: {} } : {}),
    ...options,
  });
  if (before !== undefined) answersOf(before);
  return answer;
};

const isHere = (where: Where, { key }: Asked): boolean =>
  (where === 'loopback' || !ADMIN_LISTENER_ONLY.includes(key)) &&
  (RIDER_PAGES_ON || !RIDER_PAGES.includes(key));

describe.each(WHERE)('on the %s listener of an instance that serves the pages on both', (where) => {
  it('nobody is sent to sign in by every path but the six’s, one that does not exist included', async () => {
    const page = await whole(await ask(where, { method: 'GET', path: '/admin/no-such-page' }));
    expect({ status: page.status, body: page.body }).toEqual({ status: 303, body: '' });
    const sent = new Headers(page.headers.map(([name, value]) => [name, value]));
    expect(sent.get('location')).toBe('/admin/sign-in');
    for (const [name, value] of Object.entries(ADMIN_HEADERS)) {
      expect(sent.get(name), name).toBe(value);
    }
    const form = await whole(await ask(where, { method: 'POST', path: '/admin/no-such-page' }));
    expect(form.status).toBe(403);
    expect(form.body).toContain('href="/admin/sign-in"');
    namesNobody(form.body, 'the page for a form with no session');

    const openPaths = new Map<string, string[]>();
    for (const key of NO_SESSION) {
      const [method = '', path = ''] = key.split(' ');
      openPaths.set(path, [...(openPaths.get(path) ?? []), method]);
    }
    const paths = [...new Set(ASKED.map(({ path }) => path)), '/admin/no-such-page', '/admin/'];
    for (const path of paths) {
      for (const method of ['GET', 'HEAD', 'POST', 'PUT', 'DELETE', 'OPTIONS']) {
        const what = `${method} ${path}`;
        const answer = await whole(await ask(where, { method, path }));
        const taken = openPaths.get(path);
        if (taken === undefined) {
          expect(answer, what).toEqual(method === 'GET' || method === 'HEAD' ? page : form);
        } else if (!taken.includes(method)) {
          expect(answer.status, what).toBe(405);
          expect(new Headers(answer.headers.map(([n, v]) => [n, v])).get('allow'), what).toBe(
            taken.join(', '),
          );
        } else {
          // A sign-in with no code, or with no passkey's answer, is refused; the rest are for everybody.
          const refused = ['POST /admin/sign-in', 'POST /admin/sign-in/passkey'];
          expect(answer.status, what).toBe(refused.includes(what) ? 400 : 200);
          namesNobody(answer.body, what);
        }
      }
    }
    // Nor does its size say anything of a path: it is not told apart from any other.
    const large = { form: { x: 'y'.repeat(ADMIN_FORM_LIMIT_BYTES) } };
    for (const path of ['/admin/no-such-page', '/admin/accounts/approve', '/admin/status']) {
      expect(await whole(await ask(where, { method: 'POST', path }, large)), path).toEqual(form);
    }
    const tooLarge = await ask(where, { method: 'POST', path: '/admin/sign-in' }, large);
    expect(tooLarge.status).toBe(413);
  });

  it.each(Object.entries(NOT_SIGNED_IN))(
    '%s gets exactly what nobody gets, from every route, and changes nothing',
    async (_who, options) => {
      const before = everythingKept();
      for (const route of ASKED) {
        const nobody = await whole(await ask(where, route));
        const answer = await keepingSessions(() => ask(where, route, options(where)));
        expect(await whole(answer), route.key).toEqual(nobody);
      }
      expect(everythingKept()).toBe(before);
    },
  );

  it('a request for another Host is told the address, the same for every route, and no session is looked up', async () => {
    const { fresh } = everybody.sessions[where];
    const before = seenAt(everybody.world.path);
    everybody.world.clock.ms += 1_000;
    const wrong = await whole(
      await ask(
        where,
        { method: 'GET', path: '/admin/no-such-page' },
        { host: 'elsewhere.example' },
      ),
    );
    expect(wrong.status).toBe(421);
    for (const route of ASKED) {
      for (const options of [{}, { cookie: fresh }]) {
        const answer = await ask(where, route, { ...options, host: 'elsewhere.example' });
        expect(await whole(answer), route.key).toEqual(wrong);
      }
    }
    expect(seenAt(everybody.world.path)).toEqual(before);
  });

  it('each other spelling of an admin path has one answer to somebody with no session, and none is a page', async () => {
    const answerTo = async (path: string): Promise<Whole> =>
      whole(await ask(where, { method: 'GET', path }));
    /** No admin path at all: what any path that does not exist is answered with. */
    const nowhere = await answerTo('/no-such-page');
    /** An admin path with no page. */
    const noPage = await answerTo('/admin/no-such-page');
    expect(nowhere).not.toEqual(noPage);
    for (const { path } of ADMIN_ROUTES) {
      const own = await answerTo(filled(path));
      const rest = filled(path).slice('/admin'.length);
      const top = rest === '';
      const expected: readonly (readonly [string, Whole])[] = [
        [`//admin${rest}`, nowhere],
        [`/admin/${rest}`, noPage],
        [`/admin${rest}/`, noPage],
        [`/Admin${rest}`, nowhere],
        [`/ADMIN${rest.toUpperCase()}`, nowhere],
        [`/%61dmin${rest}`, nowhere],
        [`/admin%2f${rest.slice(1)}`, nowhere],
        [`/admin${rest}%00`, top ? nowhere : noPage],
        [`/admin${rest};x`, top ? nowhere : noPage],
        // A URL resolves these two before anything is matched: they ARE the path.
        [`/admin/%2e${rest}`, top ? noPage : own],
        [`/v1/../admin${rest}`, own],
      ];
      for (const [spelling, answer] of expected) {
        expect(await answerTo(spelling), spelling).toEqual(answer);
      }
    }
  });
});

/** Every session's last-seen time, by its hash. */
function seenAt(path: string): unknown {
  const database = openDatabase(path);
  try {
    return database
      .prepare('select token_sha256, last_seen_at from admin_session order by token_sha256')
      .all();
  } finally {
    database.close();
  }
}

/** Signed in, and allowed no page that names a rider (ADR 0130 D-2.5 to D-2.7), and what each is told. */
const LIMITED: Readonly<Record<string, { readonly by: keyof Sessions; readonly told: string }>> = {
  'a one-time code’s session': { by: 'code', told: 'This page needs a confirmed passkey.' },
  'a passkey nobody confirmed on the host': {
    by: 'unconfirmed',
    told: 'This page needs a confirmed passkey.',
  },
  'a confirmed passkey that last answered more than 15 minutes ago': {
    by: 'stale',
    told: 'data-passkey="read"',
  },
};

/** What a signed-in `GET` carries when it was not opened from the pages (ADR 0130 D-2.8). */
const FROM_ELSEWHERE: Readonly<Record<string, string | null>> = {
  'no Sec-Fetch-Site': null,
  'another port of this computer': 'same-site',
  'another site': 'cross-site',
  'a word no browser sends': 'Same-Origin',
};

/** The session's own token, from a page of it. */
const csrfOf = async (where: Where, options: AdminRequestOptions): Promise<string> => {
  const page = await (await ask(where, { method: 'GET', path: '/admin/status' }, options)).text();
  const csrf = /name="csrf" value="([0-9a-f]{64})"/.exec(page)?.[1];
  if (csrf === undefined) throw new Error('the Status page carried no token');
  return csrf;
};

/** The fresh session's own token, read once and kept: reading it is a use of the session. */
const kept = new Map<Where, Promise<string>>();
function csrfFor(where: Where): Promise<string> {
  const token = kept.get(where) ?? csrfOf(where, { cookie: everybody.sessions[where].fresh });
  kept.set(where, token);
  return token;
}

/** The operator log as it is once the refusals counted so far are written: a refusal is an entry too. */
async function loggedNow(): Promise<string> {
  await everybody.world.admin?.flushRefusals();
  return JSON.stringify(
    await everybody.world.freshRead((store) => store.listOperatorLogPage(undefined, 10_000)),
  );
}

describe.each(WHERE)('signed in on the %s listener', (where) => {
  it.each(Object.entries(LIMITED))(
    '%s reads the pages that name no rider and no other, and changes nothing',
    async (_who, { by, told }) => {
      const options = { cookie: everybody.sessions[where][by] };
      const csrf = await csrfOf(where, options);
      const before = everythingKept();
      const refusals = new Map<string, Whole>();
      for (const route of ASKED) {
        if (route.decision.is === 'open' || !isHere(where, route)) continue;
        const { decision } = route;
        const form =
          decision.is === 'change' ? { csrf, ...SAMPLES[decision.action] } : { csrf, ...FINDS };
        everybody.world.clock.ms += 1_000;
        const seen = seenAt(everybody.world.path);
        const answer = await whole(
          await keepingSessions(() =>
            ask(where, route, { ...options, ...(route.method === 'POST' ? { form } : {}) }),
          ),
        );
        const row = ADMIN_ROUTES.find(({ path }) => filled(path) === route.path);
        if (by === 'stale' && row?.ownAnswer === true) {
          // Decided by its own check of the passkey, which this form has not.
          expect(decision.is, route.key).toBe('change');
          expect(answer.status, route.key).toBe(403);
          expect(answer.body, route.key).toContain('Nothing was changed');
        } else if (namesARider(route)) {
          const refusal = refusals.get(route.method) ?? answer;
          refusals.set(route.method, refusal);
          expect(answer.status, route.key).toBe(403);
          expect(answer.body, route.key).toContain(told);
          // One page for every page, and one for every form, which may say that its change was not
          // made: neither says which was asked for.
          expect(answer, route.key).toEqual(refusal);
          expect(seenAt(everybody.world.path), route.key).toEqual(seen);
        } else if (decision.is === 'page') {
          expect(answer.status, route.key).toBe(200);
        } else if (decision.is === 'redirect') {
          expect(answer.status, route.key).toBe(303);
        } else if (decision.is === 'change') {
          expect(answer.status, route.key).toBe(403);
        }
        namesNobody(beyondItsAddress(route.key, answer.body), route.key);
      }
      // Only the two searches are forms that read with the session's answer, and they are there with their switch on.
      const forms = by !== 'stale' || (RIDER_PAGES_ON && where === 'loopback');
      expect([...refusals.keys()].sort()).toEqual(forms ? ['GET', 'POST'] : ['GET']);
      expect(everythingKept()).toBe(before);
    },
  );

  it.each(Object.entries(FROM_ELSEWHERE))(
    'the owner’s own session is shown no page opened with %s, and nothing is read, logged or counted',
    async (_what, site) => {
      const options = { cookie: everybody.sessions[where].fresh, site };
      const before = await loggedNow();
      everybody.world.clock.ms += 1_000;
      const seen = seenAt(everybody.world.path);
      let refusal: Whole | undefined;
      for (const route of ASKED) {
        if (route.method !== 'GET' || route.decision.is === 'open') continue;
        if (!isHere(where, route)) continue;
        const answer = await whole(await ask(where, route, options));
        refusal ??= answer;
        expect(answer.status, route.key).toBe(403);
        expect(answer.body, route.key).toContain('Open this page from the admin pages.');
        expect(answer, route.key).toEqual(refusal);
        namesNobody(answer.body, route.key);
      }
      expect(seenAt(everybody.world.path)).toEqual(seen);
      expect(await loggedNow()).toBe(before);
      // The six are not asked: a link to the sign-in works from anywhere, and lands on Status.
      const signIn = await ask(where, { method: 'GET', path: '/admin/sign-in' }, options);
      expect(signIn.headers.get('location')).toBe('/admin/status');
      expect(seenAt(everybody.world.path)).toEqual(seen);
    },
  );

  it('a typed address or a bookmark, which a browser marks `none`, opens every page but one rider’s', async () => {
    const options = { cookie: everybody.sessions[where].fresh, site: 'none' };
    for (const route of ASKED) {
      if (route.decision.is !== 'page' || route.method !== 'GET' || !isHere(where, route)) continue;
      const answer = await ask(where, route, options);
      const opens = !FROM_PAGES_ONLY.includes(route.key);
      expect(answer.status, route.key).toBe(opens ? 200 : 403);
      if (!opens) expect(await answer.text()).toContain('Open this page from the admin pages.');
    }
  });

  it('the owner’s own session is told what a path, a method, a size and a form without its token lack, and the idle clock is not restarted', async () => {
    const options = { cookie: everybody.sessions[where].fresh };
    const missing = await whole(
      await ask(where, { method: 'GET', path: '/admin/no-such-page' }, options),
    );
    expect(missing.status).toBe(404);
    await csrfFor(where);
    everybody.world.clock.ms += 1_000;
    const seen = seenAt(everybody.world.path);
    let refused: Whole | undefined;
    for (const route of ASKED) {
      if (route.decision.is === 'open') continue;
      if (!isHere(where, route)) {
        expect(await whole(await ask(where, route, options)), route.key).toEqual(missing);
        continue;
      }
      const takes = KEYS.filter(({ path }) => filled(path) === route.path).map((key) => key.method);
      for (const method of ['HEAD', 'PUT']) {
        const answer = await ask(where, { method, path: route.path }, options);
        expect(answer.status, `${method} ${route.path}`).toBe(405);
        expect(answer.headers.get('allow'), `${method} ${route.path}`).toBe(takes.join(', '));
      }
      if (route.method !== 'POST') continue;
      const large = { ...options, form: { x: 'y'.repeat(ADMIN_FORM_LIMIT_BYTES) } };
      expect((await ask(where, route, large)).status, route.key).toBe(413);
      const csrf = 'f'.repeat(64);
      const own = await csrfFor(where);
      const badly: readonly AdminRequestOptions[] = [
        { form: {} },
        { form: { csrf } },
        { form: { csrf: own }, origin: null },
        { form: { csrf: own }, origin: 'http://localhost:3000' },
        { form: { csrf: own }, site: 'same-site' },
        { form: { csrf: own }, site: 'none' },
      ];
      for (const bad of badly) {
        const answer = await whole(await ask(where, route, { ...options, ...bad }));
        expect(answer.status, route.key).toBe(403);
        if (answer.body.startsWith('{')) {
          expect(answer.body, route.key).toBe('{"error":"refused"}');
        } else {
          refused ??= answer;
          expect(answer.body, route.key).toContain('That form was not accepted');
          expect(answer, route.key).toEqual(refused);
        }
      }
    }
    expect(seenAt(everybody.world.path)).toEqual(seen);
  });

  it('what OYL_INSTANCE_ADMIN_RIDER_PAGES covers is a path that does not exist, to the owner’s own session and to every other, unless it is on and this is the admin listener (ADR 0130 D-2.10)', async () => {
    const csrf = await csrfFor(where);
    const served = RIDER_PAGES_ON && where === 'loopback';
    const { fresh, code, unconfirmed, stale } = everybody.sessions[where];
    const before = await loggedNow();
    for (const cookie of [fresh, code, unconfirmed, stale]) {
      for (const path of RIDER_PAGES.map((key) => filled(key.split(' ')[1] ?? ''))) {
        for (const method of ['GET', 'HEAD', 'POST', 'PUT', 'DELETE', 'OPTIONS']) {
          for (const site of ['same-origin', 'cross-site']) {
            const options = {
              cookie,
              site,
              ...(method === 'POST' ? { form: { csrf, reason: 'x' } } : {}),
            };
            const sent = async (to: string): Promise<Whole> =>
              whole(await keepingSessions(() => ask(where, { method, path: to }, options)));
            const missing = await sent('/admin/no-such-page');
            expect(missing.status).toBe(404);
            const answer = await sent(path);
            if (served) expect(answer, `${method} ${path}`).not.toEqual(missing);
            else expect(answer, `${method} ${path}`).toEqual(missing);
          }
        }
      }
    }
    if (served) {
      // The owner's own request is answered, and shows a rider.
      const options = { cookie: fresh };
      const page = await ask(where, { method: 'GET', path: '/admin/riders' }, options);
      const form = await ask(
        where,
        { method: 'POST', path: '/admin/riders/search' },
        { ...options, form: { csrf, words: HOST_NAME } },
      );
      for (const answer of [page, form]) {
        expect(answer.status).toBe(200);
        expect(await answer.text()).toContain(HOST_NAME);
      }
    } else {
      // Nothing was logged or counted for it either.
      expect(await loggedNow()).toBe(before);
    }
  });

  it('the control: the owner, with a confirmed passkey just used, is shown the riders the pages name', async () => {
    const options = { cookie: everybody.sessions[where].fresh };
    const shown = async (path: string): Promise<string> => {
      const answer = await ask(where, { method: 'GET', path }, options);
      expect(answer.status, path).toBe(200);
      return answer.text();
    };
    expect(await shown('/admin/accounts')).toContain(PENDING_NAME);
    expect(await shown('/admin/rooms')).toContain(HOST_NAME);
    if (RIDER_PAGES_ON && where === 'loopback') {
      expect(await shown('/admin/riders')).toContain(HOST_NAME);
      expect(await shown('/admin/sign-ins')).toContain(HOST_NAME);
      expect(await shown(`/admin/riders/${everybody.rider.athleteId}`)).toContain(HOST_NAME);
      expect(await shown('/admin/audit')).toContain(HOST_NAME);
    }
  });
});

describe('past a limit (#5122, ADR 0069 D-4)', () => {
  it('each sign-in form answers 429 whatever it carries, a good code included, and so does a passkey sign-in', async () => {
    const once = { limit: 1, windowMs: 60_000 };
    const made = await startModerationWorld({
      admin: { loopbackPort: PORT, limits: { perAddress: once, overall: MANY } },
      unsynced: true,
    });
    try {
      const mint = async (): Promise<string> =>
        (
          await adminCode(
            { database: made.path, blobs: `${made.path}.blobs` },
            () => new Date(made.clock.ms),
          )
        ).code;
      const from = (address: string): AdminBrowser =>
        adminBrowser(made.instance.handler, {
          loopback: PORT,
          client: { address, listener: 'loopback' },
        });
      const posts = ASKED.filter(
        ({ method, decision }) => method === 'POST' && decision.is === 'open',
      );
      expect(posts).toHaveLength(3);
      for (const [index, route] of posts.entries()) {
        const browser = from(`198.51.100.${String(index + 1)}`);
        const first = await browser.send('POST', route.path, { form: {} });
        expect(first.status, route.key).not.toBe(429);
        const refused = await whole(await browser.send('POST', route.path, { form: {} }));
        expect(refused.status, route.key).toBe(429);
        const withCode = await browser.send('POST', route.path, { form: { code: await mint() } });
        expect(await whole(withCode), route.key).toEqual(refused);
      }
    } finally {
      await made.close();
    }
  });
});

describe('the main listener of the hosted instance, for the same callers (#5122, ADR 0130 D-2.2)', () => {
  /** The same accounts, sessions and admin pages behind a handler of the hosted instance. */
  const hosted = (admin: Admin): Handler =>
    createHandler({
      config: testConfig({
        moderators: { owner: everybody.world.owner.device.publicKey },
        projectDocuments: true,
      }),
      version: '9.8.7',
      notices: 'n',
      log: () => undefined,
      identity: everybody.world.identity,
      instanceKeys: everybody.world.instanceKeys,
      sealed: everybody.world.sealed,
      admin,
    });

  it('answers every admin and setup route as a path that does not exist, a live owner’s session included, and looks none up', async () => {
    const pages = everybody.world.admin;
    if (pages === undefined) throw new Error('the world has no admin pages');
    const handler = hosted(pages);
    const browser = adminBrowser(handler);
    const before = seenAt(everybody.world.path);
    everybody.world.clock.ms += 1_000;
    const callers: readonly AdminRequestOptions[] = [
      {},
      ...Object.values(NOT_SIGNED_IN).map((of) => of('tunnel')),
      ...Object.values(LIMITED).map(({ by }) => ({ cookie: everybody.sessions.tunnel[by] })),
      { cookie: everybody.sessions.tunnel.fresh },
      { host: `${TEST_ADMIN_HOST}:${String(PORT)}`, cookie: everybody.sessions.loopback.fresh },
      { host: 'elsewhere.example' },
    ];
    const routes = [...ADMIN_ROUTES, ...SETUP_ROUTES].flatMap(({ path, methods }) =>
      methods.map((method) => ({ method, path: filled(path) })),
    );
    for (const caller of callers) {
      for (const accept of ['text/html', 'application/json']) {
        const options = { ...caller, headers: { ...caller.headers, accept } };
        const missing = new Map<string, Whole>();
        for (const { method, path } of routes) {
          const form = method === 'POST' ? { form: { code: 'x' } } : {};
          let want = missing.get(method);
          if (want === undefined) {
            want = await whole(
              await browser.send(method, '/no-such-page', { ...options, ...form }),
            );
            expect(want.status).toBe(404);
            missing.set(method, want);
          }
          const answer = await browser.send(method, path, { ...options, ...form });
          expect(await whole(answer), `${method} ${path}`).toEqual(want);
        }
      }
    }
    // The sessions are there still, and none was seen: nothing was looked up.
    expect(seenAt(everybody.world.path)).toEqual(before);
    // The control: the same handler has the pages on the admin listener.
    const local = adminBrowser(handler, { loopback: PORT });
    expect((await local.send('GET', '/admin/sign-in')).status).toBe(200);
  });

  it('has no such route even if the public table comes to hold one', async () => {
    const probe = (path: string): Route => ({
      method: 'GET',
      path,
      operationId: `probe${path.replaceAll('/', '')}`,
      summary: 'A probe.',
      reaches: { exempt: 'a probe' },
      response: { contentType: 'application/json', schema: { type: 'object', description: 'x' } },
      handle: () => json({ ok: true }),
    });
    const handler = createHandler({
      config: testConfig({ projectDocuments: true }),
      version: '9.8.7',
      notices: 'n',
      log: () => undefined,
      identity: everybody.world.identity,
      instanceKeys: everybody.world.instanceKeys,
      sealed: everybody.world.sealed,
      routes: [...ROUTES, probe('/admin/probe'), probe('/setup/probe'), probe('/v1/probe')],
    });
    const missing = await whole(await adminBrowser(handler).send('GET', '/no-such-page'));
    const local = adminBrowser(handler, { loopback: PORT });
    for (const path of ['/admin/probe', '/setup/probe']) {
      expect(await whole(await adminBrowser(handler).send('GET', path)), path).toEqual(missing);
      // The control: it is in the table, and another listener finds it there.
      expect((await local.send('GET', path)).status, path).toBe(200);
    }
    // Inside a sealed request it is a route on neither listener, not even to the owner.
    const { world } = everybody;
    for (const listener of ['main', 'loopback'] as const) {
      const over: ModerationWorld = {
        ...world,
        instance: {
          ...world.instance,
          handler: (request, client) =>
            handler(request, {
              address: client?.address ?? null,
              ...(listener === 'loopback' ? { listener } : {}),
            }),
        },
      };
      const inner = async (path: string) => {
        const { status, reply, body } = await sealedHandlerCall(
          over,
          { path, token: world.owner.token, signer: world.owner.device.signingKey },
          null,
        );
        return { status, inner: reply?.status, body };
      };
      const none = await inner('/v1/no-such-route');
      expect(none.inner).toBe(404);
      for (const path of ['/admin/probe', '/setup/probe']) {
        expect(await inner(path), `${path} on the ${listener} listener`).toEqual(none);
      }
      // The control: a probe of the same table, under another path, answers there.
      expect((await inner('/v1/probe')).inner).toBe(200);
    }
  });

  /** An admin layer that calls `route` in-process for `as`, whatever client the request came from. */
  const dispatching = (route: Route, as: ClientInfo, riders?: riderRoutes.RiderData): Admin => ({
    ...(riders === undefined ? {} : { riders }),
    handle: (_request, _body, _client, seam: AdminSeam) => {
      const caller: Caller = {
        athleteId: everybody.world.owner.athleteId,
        deviceKey: everybody.world.owner.device.publicKey,
        tokenSha256: 'admin',
        standing: 'active',
      };
      return seam.dispatch(
        route.method,
        route.path.replace(/\{[A-Za-z]+\}/g, 'x0'),
        caller,
        as,
        route.method === 'POST' ? {} : undefined,
      );
    },
    flushRefusals: () => Promise.resolve(),
    sweepRateLimits: () => undefined,
    rateLimitSweepPeriodMs: 60_000,
  });

  it('the in-process dispatch refuses the main listener, and a request with no listener named, for every route it reaches', async () => {
    const reached = ROUTES.filter((route) => route.admin === 'read' || route.admin === 'change');
    expect(reached.length).toBeGreaterThan(10);
    for (const route of reached) {
      const through = async (as: ClientInfo): Promise<Response> =>
        adminBrowser(hosted(dispatching(route, as)), { loopback: PORT }).send('GET', '/admin');
      for (const as of [{ address: null }, { address: '127.0.0.1', listener: undefined }]) {
        const refused = await through(as);
        expect(refused.status, route.operationId).toBe(404);
        expect(codeOf(await refused.json()), route.operationId).toBe('not_found');
      }
      // The control: named as the admin listener, the route itself answers.
      const answered = await through({ address: null, listener: 'loopback' });
      expect(codeOf(await answered.json()), route.operationId).not.toBe('not_found');
    }
  });

  /** Asks `route` in-process, of a handler whose pages about riders are on where `riders` is given. */
  const inProcess = async (
    route: Route,
    as: ClientInfo,
    riders?: riderRoutes.RiderData,
  ): Promise<Whole> =>
    whole(
      await adminBrowser(hosted(dispatching(route, as, riders)), { loopback: PORT }).send(
        'GET',
        '/admin',
      ),
    );

  it('suspends and lifts a suspension for the admin listener alone, and only with the pages about riders on (#5119, ADR 0130 D-2.10)', async () => {
    const riders: riderRoutes.RiderData = { answer: () => Promise.reject(new Error('not asked')) };
    const both = ROUTES.filter((route) => route.admin === 'rider-pages');
    expect(both.map(({ method, path }) => `${method} ${path}`)).toEqual([
      'POST /v1/moderation/athletes/{athleteId}/suspend',
      'POST /v1/moderation/athletes/{athleteId}/unsuspend',
    ]);
    const admin: ClientInfo = { address: null, listener: 'loopback' };
    for (const route of both) {
      const refusals = [
        await inProcess(route, admin),
        await inProcess(route, { address: null }, riders),
        await inProcess(route, { address: '127.0.0.1', listener: undefined }, riders),
      ];
      for (const refused of refusals) {
        expect([refused.status, codeOf(JSON.parse(refused.body))]).toEqual([404, 'not_found']);
      }
      // The control: on the admin listener, with the pages on, the route itself answers.
      const answered = await inProcess(route, admin, riders);
      expect(codeOf(JSON.parse(answered.body)), route.operationId).toBe('validation_failed');
    }
  });

  it('and it reaches five moderation routes, and refuses to read what the Moderation screen reads (ADR 0069 D-9, ADR 0130 D-10)', async () => {
    const moderation = ROUTES.filter(({ path }) => path.startsWith('/v1/moderation/'));
    const reached = moderation.filter((route) => route.admin !== undefined);
    expect(reached.map(({ method, path }) => `${method} ${path}`).sort()).toEqual([
      'GET /v1/moderation/registrations',
      'POST /v1/moderation/athletes/{athleteId}/suspend',
      'POST /v1/moderation/athletes/{athleteId}/unsuspend',
      'POST /v1/moderation/registrations/{athleteId}/approve',
      'POST /v1/moderation/registrations/{athleteId}/refuse',
    ]);
    const others = moderation.filter((route) => route.admin === undefined);
    expect(others.length).toBeGreaterThan(10);
    for (const route of others) {
      const refused = await adminBrowser(
        hosted(dispatching(route, { address: null, listener: 'loopback' })),
        { loopback: PORT },
      ).send('GET', '/admin');
      expect(refused.status, route.operationId).toBe(404);
      expect(codeOf(await refused.json()), route.operationId).toBe('not_found');
    }
  });
});

describe('inside a sealed request (#5122, ADR 0130 D-2.3)', () => {
  it('no admin or setup path is a route, even to the owner', async () => {
    const { world } = everybody;
    const sealed = async (method: string, path: string) => {
      const { status, reply, body } = await sealedCall(world, {
        method,
        path,
        token: world.owner.token,
        signer: world.owner.device.signingKey,
        ...(method === 'POST' ? { body: {} } : {}),
      });
      return { status, inner: reply?.status, body };
    };
    for (const method of ['GET', 'POST']) {
      const missing = await sealed(method, '/v1/no-such-route');
      expect(missing.inner).toBe(404);
      for (const { path, methods } of [...ADMIN_ROUTES, ...SETUP_ROUTES]) {
        if (!methods.includes(method as 'GET')) continue;
        expect(await sealed(method, filled(path)), `${method} ${path}`).toEqual(missing);
      }
    }
  });

  it('what the admin pages reach is no route to a rider or a suspended one, and the owner’s is none to the deputy', async () => {
    const { world, rider, suspended, wayOut } = everybody;
    const callers = [
      ['a rider', rider.token, rider.device],
      ['the deputy', world.deputy.token, world.deputy.device],
      ['a suspended rider', wayOut, suspended.device],
    ] as const;
    for (const route of ROUTES) {
      if (route.admin === undefined || route.admin === 'never') continue;
      for (const [who, token, signer] of callers) {
        if (who === 'the deputy' && route.reaches !== 'owner') continue;
        const { reply, body } = await sealedCall(world, {
          method: route.method,
          path: route.path.replace(/\{[A-Za-z]+\}/g, 'x0'),
          token,
          signer: signer.signingKey,
          ...(route.method === 'POST' ? { body: {} } : {}),
        });
        const what = `${route.operationId} by ${who}`;
        if (who === 'a suspended rider' && route.reaches !== 'owner') {
          expect(codeOf(body), what).toBe('account_suspended');
        } else {
          expect(reply?.status, what).toBe(404);
          expect(codeOf(body), what).toBe('not_found');
        }
      }
    }
  });
});

/** What the operator log holds from `where`'s pages, oldest first, but for the refusals counted. */
async function entriesBy(where: Where): Promise<readonly OperatorLogEntry[]> {
  await everybody.world.admin?.flushRefusals();
  const page = await everybody.world.freshRead((store) =>
    store.listOperatorLogPage(undefined, 10_000),
  );
  return page
    .filter(({ source, action }) => source === `admin_${where}` && action !== 'admin_refused')
    .reverse();
}

/**
 * {@link SAMPLES}, each naming something that is there, so the change is made:
 * two riders who wait, a room that is open and a passkey to revoke. The one
 * that cannot succeed here is the check of a model, which needs a server to
 * ask: it says that there is none, and changes nothing else.
 * *Show* changes nothing of a rider's: what is new is its entries. The rider
 * suspended is back again before the two changes after it, in the table's order.
 */
async function realSamples(where: Where): Promise<Samples> {
  const { world, rider, changed } = everybody;
  const paths = { database: world.path, blobs: `${world.path}.blobs` };
  const now = (): Date => new Date(world.clock.ms);
  const [approved, refused] = [await world.rider('To approve'), await world.rider('To refuse')];
  const { roomId } = await madeRoom(world, rider.token, { kind: 'group' });
  const spare = await passkeySessionOn(everybody.browser[where], paths, now, { confirm: false });
  await world.freshRead(async (store) => store.endAdminSession(await sha256Hex(spare.token)));
  const id = (await world.freshRead((store) => store.listAdminPasskeys())).at(-1)?.id ?? '';
  // One the other listener asked for may still wait, and then no second is taken.
  const database = openDatabase(world.path);
  try {
    database.prepare('delete from backup_request').run();
    // For *Show*: an address to show.
    database
      .prepare(
        `insert or ignore into recovery_email (athlete_id, address, confirmed_at) values (?, 'marked@example.org', 1)`,
      )
      .run(rider.athleteId);
    // A second device, which may be revoked; the first is the rider's own.
    database
      .prepare(
        'insert or ignore into device_key (public_key, athlete_id, added_at) values (?, ?, 1)',
      )
      .run(SECOND_DEVICE, changed.athleteId);
  } finally {
    database.close();
  }
  const about = { athleteId: changed.athleteId };
  return {
    ...SAMPLES,
    rider_suspend: { ...SAMPLES.rider_suspend, ...about },
    rider_unsuspend: { ...SAMPLES.rider_unsuspend, ...about },
    rider_end_sessions: { ...SAMPLES.rider_end_sessions, ...about },
    rider_revoke_device: { ...SAMPLES.rider_revoke_device, ...about, deviceKey: SECOND_DEVICE },
    passkey_revoke: { id },
    registration_approve: { athleteId: approved.athleteId, reason: 'Known to the club' },
    registration_refuse: { athleteId: refused.athleteId, reason: 'Not known to the club' },
    rider_email: { athleteId: rider.athleteId },
    room_end: { roomId, reason: 'stuck', confirm: roomShortCode(roomId) },
  };
}

/**
 * ADR 0130 D-2.10 puts more behind the switch than the rows of a table: the
 * data routes the pages read, their entries in the operator log, and what the
 * owner's phone is told. ADR 0132 D-3 takes Accounts and Rooms out of that:
 * their entries are written, and count, on or off.
 */
describe('what OYL_INSTANCE_ADMIN_RIDER_PAGES covers beside the pages (#5119, ADR 0130 D-2.10, ADR 0132 D-3)', () => {
  /** Each data route, by the name `rider-routes.ts` exports it under, and what a page asks it with. */
  const DATA_CALLS: Readonly<Record<string, (id: string) => Record<string, unknown>>> = {
    RIDERS_DATA_ROUTE: () => ({ state: null, sort: 'newest', search: null, after: null }),
    SIGN_INS_DATA_ROUTE: () => ({
      from: null,
      until: null,
      kind: null,
      country: null,
      who: null,
      after: null,
    }),
    RIDER_DATA_ROUTE: (id) => ({ id, list: null, before: null }),
    RIDER_EMAIL_DATA_ROUTE: (id) => ({ id }),
    RIDER_DECIDE_DATA_ROUTE: (id) => ({ id, reportId: null }),
    AUDIT_DATA_ROUTE: () => ({
      from: null,
      to: null,
      log: null,
      who: null,
      action: null,
      outcome: null,
      before: null,
      words: null,
    }),
    RIDER_SESSIONS_DATA_ROUTE: () => ({ id: changed.athleteId, why: 'rider_asked' }),
    RIDER_REVOKE_DATA_ROUTE: () => ({
      id: changed.athleteId,
      deviceKey: SECOND_DEVICE,
      why: 'device_lost',
    }),
  };
  /** The two that change something: they answer with what came of it, and name nobody. */
  const DATA_CHANGES = ['RIDER_SESSIONS_DATA_ROUTE', 'RIDER_REVOKE_DATA_ROUTE'];
  const DATA_ROUTES = Object.entries(riderRoutes).flatMap(([name, path]) =>
    name.endsWith('_DATA_ROUTE') ? [[name, String(path)] as const] : [],
  );
  const ENTRIES = [
    'riders_listed',
    'sign_ins_listed',
    'rider_opened',
    'rider_email_shown',
    'rider_suspended',
    'rider_unsuspended',
    'rider_sessions_ended',
    'rider_device_revoked',
    'audit_opened',
  ];
  /** A third device of the rider who is changed: the data routes' own case revokes the second. */
  const THIRD_DEVICE = 'c'.repeat(64);

  let world: ModerationWorld;
  let rider: Rider;
  /** The rider the changes are made to, so that the other's room and name stay as they are. */
  let changed: Rider;
  let browser: Readonly<Record<Where, AdminBrowser>>;
  let owner: Readonly<Record<Where, PasskeySession>>;
  beforeAll(async () => {
    const router = fakeRoomRouter();
    world = await startModerationWorld({
      admin: {
        loopbackPort: PORT,
        riderPages: RIDER_PAGES_ON,
        limits: { perAddress: MANY, overall: MANY, stepUpPerSession: MANY },
      },
      signInRecords: {},
      registration: 'approval',
      config: { registration: 'approval' },
      operateRooms: router,
      unsynced: true,
    });
    await world.rider(PENDING_NAME);
    rider = await world.rider(HOST_NAME);
    changed = await world.rider('Changed Marked-Rider');
    inThisFile((database) => {
      for (const { athleteId } of [rider, changed]) {
        database
          .prepare(
            `update athlete set registration_state = 'active', activated_at = 1 where id = ?`,
          )
          .run(athleteId);
      }
      for (const key of [SECOND_DEVICE, THIRD_DEVICE]) {
        database
          .prepare('insert into device_key (public_key, athlete_id, added_at) values (?, ?, 1)')
          .run(key, changed.athleteId);
      }
      database
        .prepare(
          `insert into recovery_email (athlete_id, address, confirmed_at) values (?, 'marked@example.org', 1)`,
        )
        .run(rider.athleteId);
      // For the Audit log: an entry about a rider, and one whose reason a search finds.
      database
        .prepare(
          `insert into moderation_log (actor_athlete_id, action, target_athlete_id, reason, at)
           values (?, 'approve_registration', ?, 'Hosting for the club', 1)`,
        )
        .run(world.owner.athleteId, rider.athleteId);
    });
    const room = await madeRoom(world, rider.token, { kind: 'group' });
    router.held.push({ roomId: room.roomId, phase: 'running', athleteIds: [rider.athleteId] });
    browser = {
      loopback: adminBrowser(world.instance.handler, { loopback: PORT }),
      tunnel: adminBrowser(world.instance.handler),
    };
    const paths = { database: world.path, blobs: `${world.path}.blobs` };
    const session = (where: Where): Promise<PasskeySession> =>
      passkeySessionOn(browser[where], paths, () => new Date(world.clock.ms), { confirm: true });
    owner = { loopback: await session('loopback'), tunnel: await session('tunnel') };
  });
  afterAll(() => world.close());

  function inThisFile<T>(run: (database: ReturnType<typeof openDatabase>) => T): T {
    const database = openDatabase(world.path);
    try {
      return run(database);
    } finally {
      database.close();
    }
  }
  /** Every entry of a page that shows riders, or of how many it has shown, since `after`. */
  const entriesAfter = (after: number): readonly string[] =>
    inThisFile((database) =>
      (
        database
          .prepare(
            `select source, action from operator_log
             where id > ? and (action like 'rider%' or action like '%_listed' or action = 'audit_opened') order by id`,
          )
          .all(after) as { source: string; action: string }[]
      ).map(({ source, action }) => `${source} ${action}`),
    );
  const newestEntry = (): number =>
    inThisFile((database) =>
      Number(
        (database.prepare('select max(id) as id from operator_log').get() as { id: number }).id,
      ),
    );
  const open = async (where: Where, path: string): Promise<Response> =>
    browser[where].send('GET', path, { cookie: owner[where].token });

  /** Every page and form the switch covers, asked by the owner as the pages ask, on `where`. */
  async function askAllThatIsCovered(where: Where): Promise<Readonly<Record<string, number>>> {
    const cookie = owner[where].token;
    const csrf = await csrfOnPage(browser[where], cookie, '/admin/status');
    const statuses: Record<string, number> = {};
    // The page a rider's page closes to takes the session's answer away, so it is asked last.
    for (const key of [...RIDER_PAGES].sort(
      (a, b) => Number(a === CLOSED) - Number(b === CLOSED),
    )) {
      const [method = '', path = ''] = key.split(' ');
      const decision = DECISIONS[key];
      const action = decision?.is === 'change' ? decision.action : undefined;
      const { athleteId } = action === undefined || action === 'rider_email' ? rider : changed;
      const form =
        action === undefined
          ? { csrf, ...FINDS }
          : await steppedUpForm(
              browser[where],
              owner[where],
              // With the switch off no check is made for these, so the form holds another's.
              RIDER_PAGES_ON ? action : 'backup_now',
              RIDER_PAGES_ON
                ? {
                    ...SAMPLES[action],
                    athleteId,
                    ...(action === 'rider_revoke_device' ? { deviceKey: THIRD_DEVICE } : {}),
                  }
                : {},
              { page: '/admin/status' },
            );
      const answer = await browser[where].send(method, path.replace('{id}', athleteId), {
        cookie,
        ...(method === 'POST' ? { form } : {}),
      });
      statuses[key] = answer.status;
    }
    return statuses;
  }

  it('each data route answers the owner on the admin listener with it on, and nobody anywhere with it off', async () => {
    // One added with nothing to ask it with here is red.
    expect(DATA_ROUTES.map(([name]) => name).sort()).toEqual(Object.keys(DATA_CALLS).sort());
    const caller: Caller = {
      athleteId: world.owner.athleteId,
      deviceKey: world.owner.device.publicKey,
      tokenSha256: await sha256Hex(owner.loopback.token),
      standing: 'active',
    };
    expect(world.admin?.riders !== undefined).toBe(RIDER_PAGES_ON);
    for (const [name, path] of DATA_ROUTES) {
      for (const listener of ['loopback', undefined] as const) {
        const call = {
          caller,
          outside: false,
          body: DATA_CALLS[name]?.(rider.athleteId) ?? {},
        };
        const handler = createHandler({
          config: testConfig({ moderators: { owner: world.owner.device.publicKey } }),
          version: '9.8.7',
          notices: 'n',
          log: () => undefined,
          identity: world.identity,
          admin: {
            ...(world.admin as Admin),
            handle: (_request, _body, _client, seam) =>
              seam.riders('POST', path, { address: null, listener }, call),
          },
        });
        const before = newestEntry();
        const answer = await adminBrowser(handler, { loopback: PORT }).send('GET', '/admin');
        const text = await answer.text();
        const answers = RIDER_PAGES_ON && listener === 'loopback';
        expect(answer.status, `${name} on ${String(listener)}`).toBe(answers ? 200 : 404);
        expect(text.includes(HOST_NAME), name).toBe(answers && !DATA_CHANGES.includes(name));
        if (!answers) {
          expect(codeOf(JSON.parse(text)), name).toBe('not_found');
          expect(newestEntry(), name).toBe(before);
        }
      }
    }
  });

  it('its pages and forms leave an entry for each look-up and change with it on, and none with it off; Accounts and Rooms leave theirs either way', async () => {
    // The Audit log's entry is one for each session, and the test before this read it.
    owner = { ...owner, loopback: await freshLoopback() };
    for (const where of WHERE) {
      const start = newestEntry();
      const served = RIDER_PAGES_ON && where === 'loopback';
      for (const [key, status] of Object.entries(await askAllThatIsCovered(where))) {
        expect(status, `${key} on ${where}`).toBe(served ? 200 : 404);
      }
      const left = entriesAfter(start);
      expect([...new Set(left)].sort()).toEqual(
        served ? ENTRIES.map((action) => `admin_loopback ${action}`).sort() : [],
      );
    }
    owner = { ...owner, loopback: await freshLoopback() };
    for (const where of WHERE) {
      const start = newestEntry();
      expect(await (await open(where, '/admin/accounts')).text()).toContain(PENDING_NAME);
      expect(await (await open(where, '/admin/rooms')).text()).toContain(HOST_NAME);
      expect(entriesAfter(start)).toEqual([
        `admin_${where} accounts_listed`,
        `admin_${where} rooms_listed`,
      ]);
    }
  });

  it('and the phone is told of 200, 1,000 and 5,000 riders by its pages with it on alone, and by Accounts either way', async () => {
    const told = async (run: () => Promise<unknown>): Promise<readonly number[]> => {
      const { marks } = await world.freshRead((store) => store.alertActivity(undefined));
      await run();
      const seen = await world.freshRead((store) => store.alertActivity(marks));
      return [seen.ridersShown200, seen.ridersShown1000, seen.ridersShown5000];
    };
    owner = { ...owner, loopback: await freshLoopback() };
    // One rider more, on any page that counts, and the day has reached all three.
    inThisFile((database) => {
      database
        .prepare(
          `insert into operator_log (at, source, action, detail, outcome)
           values (?, 'admin_loopback', 'accounts_listed', 'shown=4999', 'done')`,
        )
        .run(Math.floor(world.clock.ms / 1000));
    });
    for (const where of ['tunnel', 'loopback'] as const) {
      expect(await told(() => askAllThatIsCovered(where)), where).toEqual(
        RIDER_PAGES_ON && where === 'loopback' ? [1, 1, 1] : [0, 0, 0],
      );
    }
    // Once a day each: said already with it on, and for the first time with it off.
    owner = { ...owner, loopback: await freshLoopback() };
    expect(await told(() => open('loopback', '/admin/accounts'))).toEqual(
      RIDER_PAGES_ON ? [0, 0, 0] : [1, 1, 1],
    );
  });

  /** Another session of the owner's: the page a rider's page closes to took the last one's answer. */
  const freshLoopback = (): Promise<PasskeySession> =>
    passkeySessionOn(
      browser.loopback,
      { database: world.path, blobs: `${world.path}.blobs` },
      () => new Date(world.clock.ms),
      { confirm: true },
    );
});

// ⚠️ Last: it makes changes, each for real, in the world the rest of the file shares.
describe.each(WHERE)('each decision is what the %s listener does (#5122)', (where) => {
  let samples: Samples;
  beforeAll(async () => {
    // The page to suspend an account opens on an answer of the last 3 minutes alone (ADR 0132 D-7).
    const now = String(Math.floor(everybody.world.clock.ms / 1000));
    const token_sha256 = await sha256Hex(everybody.owner[where].token);
    answersOf([{ token_sha256, passkey_answered_at: now }]);
    samples = await realSamples(where);
  });
  /** Every change made, by which route: one each. */
  const made: AdminChange[] = [];
  /** Every route whose case ran to its end. */
  const asked = new Set<string>();

  const holdsARider = (text: string): boolean =>
    text.includes('Marked-Rider') ||
    [everybody.rider, everybody.pending, everybody.suspended].some(({ athleteId }) =>
      text.includes(athleteId),
    );
  const said = ({ key, decision }: Asked): boolean =>
    (decision.is === 'page' || decision.is === 'change') &&
    decision.namesARider &&
    !NAMES_NONE_YET.includes(key);
  const ON_IT = ASKED.filter(
    (route) =>
      route.decision.is !== 'open' &&
      route.decision.is !== 'redirect' &&
      // Asked in a case of its own, with words: a search that names nothing is refused.
      route.decision.is !== 'search' &&
      isHere(where, route),
  );

  it.each(
    ON_IT.filter(({ method }) => method === 'GET').map((route) => [route.key, route] as const),
  )('%s names a rider to the owner if it is said to', async (key, route) => {
    const answer = await ask(where, route, { cookie: everybody.owner[where].token });
    expect(answer.status, key).toBe(200);
    expect(holdsARider(beyondItsAddress(key, await answer.text())), key).toBe(said(route));
    asked.add(key);
  });

  it('a form that is no change names a rider to the owner if it is said to, and not otherwise', async () => {
    const { token } = everybody.owner[where];
    const csrf = await csrfOf(where, { cookie: token });
    const forms = ASKED.filter(
      (route) =>
        route.method === 'POST' &&
        (route.decision.is === 'action' || route.decision.is === 'search') &&
        isHere(where, route),
    );
    const named: string[] = [];
    for (const route of forms) {
      const answer = await keepingSessions(() =>
        ask(where, route, { cookie: token, form: { csrf, ...FINDS } }),
      );
      if (holdsARider(await answer.text())) named.push(route.key);
    }
    expect(named).toEqual(forms.filter(namesARider).map(({ key }) => key));
    // The control: with the switch on, both of them are there to name somebody.
    expect(named).toHaveLength(RIDER_PAGES_ON && where === 'loopback' ? 2 : 0);
  });

  it.each(
    ON_IT.filter(({ method }) => method === 'POST').map((route) => [route.key, route] as const),
  )(
    '%s makes the change it is said to make, of all that a passkey check is made for',
    async (key, route) => {
      const { token, authenticator } = everybody.owner[where];
      const { decision } = route;
      const changed = decision.is === 'change' ? samples[decision.action].athleteId : undefined;
      const path = route.path.startsWith('/admin/riders/')
        ? route.path.replace(NO_PASSKEY, changed ?? '')
        : route.path.replace(NO_PASSKEY, samples.passkey_revoke.id ?? '');
      const takes: AdminChange[] = [];
      for (const action of Object.keys(ADMIN_CHANGES) as AdminChange[]) {
        const form = await steppedUpForm(
          everybody.browser[where],
          { token, authenticator },
          action,
          samples[action],
          { page: '/admin/status' },
        );
        const logged = await entriesBy(where);
        const before = everythingKept();
        const answer = await keepingSessions(() =>
          ask(where, { ...route, path }, { cookie: token, form }),
        );
        const text = await answer.text();
        const what = `${key} with a check for ${action}`;
        if (everythingKept() === before) {
          expect(holdsARider(beyondItsAddress(key, text)), what).toBe(false);
          continue;
        }
        // The change itself, and not a check that was used up or an entry for one that failed.
        const entries = (await entriesBy(where)).slice(logged.length);
        expect(
          entries.map((entry) =>
            entry.action.endsWith('_listed') || entry.action === 'rider_opened'
              ? entry.action
              : entry.outcome === 'done'
                ? entry.outcome
                : entry.detail,
          ),
          what,
        ).toEqual([
          action === 'analysis_check' ? 'no_address' : 'done',
          // The page it is answered with shows riders, so that look-up is an entry too (#5119).
          ...(route.path.startsWith('/admin/accounts/') ? ['accounts_listed'] : []),
          ...(route.path.startsWith('/admin/rooms/') ? ['rooms_listed'] : []),
          ...(route.path.startsWith('/admin/riders/') ? ['rider_opened'] : []),
        ]);
        expect(holdsARider(text), what).toBe(said(route));
        takes.push(action);
      }
      expect(takes, key).toEqual(decision.is === 'change' ? [decision.action] : []);
      made.push(...takes);
      asked.add(key);
    },
  );

  it('the control: every route was asked, and every change there is was made by one of them, but for those that are not here', () => {
    expect([...asked].sort()).toEqual(ON_IT.map(({ key }) => key).sort());
    expect(made.sort()).toEqual(
      Object.keys(ADMIN_CHANGES)
        .filter(
          (action) =>
            (where === 'loopback' || action !== 'emergency_kit') &&
            (!RIDER_CHANGES.includes(action as AdminChange) ||
              (where === 'loopback' && RIDER_PAGES_ON)),
        )
        .sort(),
    );
  });
});
