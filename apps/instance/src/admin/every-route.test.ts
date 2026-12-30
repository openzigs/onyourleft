// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **Every admin route, asked by every kind of caller, on every listener**
 * (#5122, ADR 0130 D-2, "The test that holds it").
 *
 * The routes are read from the routers' own tables, `ADMIN_ROUTES`,
 * `SETUP_ROUTES` and `ROUTES`, never listed here. What IS written here is a
 * decision for each: {@link DECISIONS} says what a route is, and
 * {@link NO_SESSION} is this test's own copy of the six that answer without a
 * session. A route added to a table with no decision is a red test, and so is
 * a decision for a route that is gone.
 *
 * An answer is compared whole, its status, headers and body. Every caller with
 * no live admin session gets, byte for byte, what nobody gets.
 *
 * ⚠️ {@link LIMITED} pins what the pages answer TODAY to a session that ADR
 * 0130 D-2.5 to D-2.8 will allow less. Those locks are the next pull request
 * of #5122, and that list is what it changes.
 *
 * The hosted main listener over real TCP, with the VPS file's own settings, is
 * `main-listener-instance.test.ts`'s.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { sha256Hex } from '../auth/crypto.ts';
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
import { fakeRoomRouter } from '../operate/rooms-testing.ts';
import { adminCode, adminPasskeysRevoke } from '../operator/commands.ts';
import { json, type ClientInfo, type Route } from '../route-kit.ts';
import { ROUTES } from '../routes.ts';
import { madeRoom } from '../rooms/rooms-testing.ts';
import { sealedCall } from '../sealed/sealed-testing.ts';
import { isSetupPath, SETUP_ROUTES } from '../setup/setup-routes.ts';
import { openDatabase } from '../store/node-sqlite.ts';
import {
  ADMIN_COOKIE,
  ADMIN_IDLE_SECONDS,
  ADMIN_LIFETIME_SECONDS,
  isAdminPath,
  LOOPBACK_COOKIE,
  type Admin,
  type AdminSeam,
} from './admin.ts';
import { ADMIN_ROUTES } from './admin-routes.ts';
import {
  adminBrowser,
  cookieOf,
  csrfOnPage,
  passkeySessionOn,
  type AdminBrowser,
  type AdminRequestOptions,
} from './admin-testing.ts';
import { ADMIN_HEADERS } from './headers.ts';

/** The six routes answered with no session, and no others (ADR 0130 D-2.4): this test's own copy. */
const NO_SESSION: readonly string[] = [
  'GET /admin/sign-in',
  'POST /admin/sign-in',
  'POST /admin/sign-in/passkey-options',
  'POST /admin/sign-in/passkey',
  'GET /admin/admin.css',
  'GET /admin/passkey.js',
];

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
  /** A change, which needs a fresh passkey check of its own: a form that is whole but for that. */
  | { readonly is: 'change'; readonly fields: Readonly<Record<string, string>> };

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
    fields: { athleteId: 'waiting', reason: 'Known to the club' },
  },
  'POST /admin/accounts/refuse': {
    is: 'change',
    fields: { athleteId: 'waiting', reason: 'Not known to the club' },
  },
  'GET /admin/backups': { is: 'page', namesARider: false },
  'POST /admin/backups': { is: 'change', fields: {} },
  'GET /admin/analysis': { is: 'page', namesARider: false },
  'POST /admin/analysis/offer': { is: 'change', fields: { offer: 'local', on: 'on' } },
  'POST /admin/analysis/check': { is: 'change', fields: { model: 'a-model' } },
  'POST /admin/analysis/model': { is: 'change', fields: { localModel: 'a-model' } },
  'POST /admin/analysis/address': {
    is: 'change',
    fields: { localUrl: 'http://127.0.0.1:11434/v1' },
  },
  'POST /admin/analysis/clear': { is: 'change', fields: {} },
  'GET /admin/rooms': { is: 'page', namesARider: true },
  'POST /admin/rooms/end': {
    is: 'change',
    fields: { roomId: 'room', reason: 'stuck', confirm: 'code' },
  },
  'GET /admin/keys': { is: 'page', namesARider: false },
  'POST /admin/keys/rotate': { is: 'change', fields: { confirm: 'rotate' } },
  'POST /admin/keys/emergency-kit': { is: 'change', fields: {} },
  'GET /admin/log': { is: 'page', namesARider: true },
  'GET /admin/problems': { is: 'page', namesARider: false },
  'GET /admin/passkeys': { is: 'page', namesARider: false },
  'POST /admin/passkeys/options': { is: 'action' },
  'POST /admin/passkeys/add': { is: 'action' },
  'POST /admin/passkeys/{id}/revoke': { is: 'change', fields: { id: NO_PASSKEY } },
  'POST /admin/step-up': { is: 'action' },
};

/** The routes served on the admin listener only (ADR 0080 D-4): this test's own copy, too. */
const ADMIN_LISTENER_ONLY: readonly string[] = ['POST /admin/keys/emergency-kit'];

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
  it('and every decision a route: one added to the router’s table with none is refused here', () => {
    expect(KEYS.map(({ key }) => key).sort()).toEqual(Object.keys(DECISIONS).sort());
  });

  it('six are answered with no session, and they are the six named', () => {
    const open = ASKED.filter(({ decision }) => decision.is === 'open').map(({ key }) => key);
    expect(open).toHaveLength(6);
    expect([...open].sort()).toEqual([...NO_SESSION].sort());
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
      if (route.admin === 'read' || route.admin === 'change') {
        expect(['owner', 'moderation'], route.operationId).toContain(route.reaches);
        expect(route.sealed, route.operationId).toBe('only');
      }
    }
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
  /** The suspended rider's own session, which reaches their export and nothing here. */
  readonly wayOut: string;
  readonly browser: Readonly<Record<Where, AdminBrowser>>;
  readonly sessions: Readonly<Record<Where, Sessions>>;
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
      limits: { perAddress: MANY, overall: MANY, stepUpPerSession: MANY },
      kitSecrets: [
        { variable: 'OYL_INSTANCE_SECRET_KEY', file: 'secret-key', text: 'k', generated: false },
      ],
    },
    registration: 'approval',
    config: { registration: 'approval' },
    operateRooms: router,
    unsynced: true,
  });
  const now = (): Date => new Date(world.clock.ms);
  const paths = { database: world.path, blobs: `${world.path}.blobs` };
  const approve = async (rider: Rider): Promise<void> => {
    const done = await world.as(
      world.owner,
      'POST',
      `/v1/moderation/registrations/${rider.athleteId}/approve`,
      { reason: 'Known to the club' },
    );
    expect(done.status).toBe(200);
  };
  const rider = await world.rider(HOST_NAME);
  await approve(rider);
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
  const passkeySession = async (where: Where, confirm: boolean): Promise<string> =>
    (await passkeySessionOn(browser[where], paths, now, { confirm })).token;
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
  const fresh = await onBoth((where) => passkeySession(where, true));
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
    fresh: fresh[where],
  });
  everybody = {
    world,
    rider,
    pending,
    suspended,
    wayOut: (leave.body as { sessionToken: string }).sessionToken,
    browser,
    sessions: { loopback: of('loopback'), tunnel: of('tunnel') },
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
};
const bearer = (token: string): AdminRequestOptions => ({
  headers: { authorization: `Bearer ${token}` },
});
const cookies = (value: string): AdminRequestOptions => ({ headers: { cookie: value } });

/** One route, as `options` asks it: a form with no token for a `POST`. */
const ask = (
  where: Where,
  { method, path }: { readonly method: string; readonly path: string },
  options: AdminRequestOptions = {},
): Promise<Response> =>
  everybody.browser[where].send(method, path, {
    ...(method === 'POST' ? { form: {} } : {}),
    ...options,
  });

const isHere = (where: Where, { key }: Asked): boolean =>
  where === 'loopback' || !ADMIN_LISTENER_ONLY.includes(key);

describe.each(WHERE)('on the %s listener of an instance that serves the pages on both', (where) => {
  it('nobody is sent to sign in by every route but the six, with an empty body', async () => {
    const missing = await whole(await ask(where, { method: 'GET', path: '/admin/no-such-page' }));
    expect(missing.status).toBe(404);
    for (const route of ASKED) {
      const answer = await whole(await ask(where, route));
      if (!isHere(where, route)) {
        expect(answer, route.key).toEqual(missing);
      } else if (route.decision.is === 'open') {
        // A sign-in with no code, or with no passkey's answer, is refused; the rest are for everybody.
        const refused = ['POST /admin/sign-in', 'POST /admin/sign-in/passkey'];
        expect(answer.status, route.key).toBe(refused.includes(route.key) ? 400 : 200);
        namesNobody(answer.body, route.key);
      } else {
        const { status, body, headers } = answer;
        expect({ status, body }, route.key).toEqual({ status: 303, body: '' });
        const sent = new Headers(headers.map(([name, value]) => [name, value]));
        expect(sent.get('location'), route.key).toBe('/admin/sign-in');
        for (const [name, value] of Object.entries(ADMIN_HEADERS)) {
          expect(sent.get(name), `${name} on ${route.key}`).toBe(value);
        }
      }
    }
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

  it('other spellings of an admin path are never a page to somebody with no session', async () => {
    for (const { path } of ADMIN_ROUTES) {
      if (path === '/admin/admin.css' || path === '/admin/passkey.js') continue;
      const rest = filled(path).slice('/admin'.length);
      for (const spelling of [
        `//admin${rest}`,
        `/admin/${rest}`,
        `/admin${rest}/`,
        `/Admin${rest}`,
        `/ADMIN${rest.toUpperCase()}`,
        `/%61dmin${rest}`,
        `/admin%2f${rest.slice(1)}`,
        `/admin${rest}%00`,
        `/admin${rest};x`,
        `/admin/%2e${rest}`,
        `/v1/../admin${rest}`,
      ]) {
        const answer = await whole(await ask(where, { method: 'GET', path: spelling }));
        // The sign-in page itself, by a spelling the URL resolves to it.
        if (path === '/admin/sign-in' && answer.status === 200) continue;
        expect([303, 404, 405], spelling).toContain(answer.status);
        namesNobody(answer.body, spelling);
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

/**
 * Signed in, and allowed less by ADR 0130 D-2.5 to D-2.9 than the pages allow
 * today: what each sends. None may make a change.
 */
const LIMITED: Readonly<Record<string, (where: Where) => AdminRequestOptions>> = {
  'a one-time code’s session': (where) => ({ cookie: everybody.sessions[where].code }),
  'a passkey nobody confirmed on the host': (where) => ({
    cookie: everybody.sessions[where].unconfirmed,
  }),
  'a confirmed passkey that last answered more than 15 minutes ago': (where) => ({
    cookie: everybody.sessions[where].stale,
  }),
  'the cookie’s name sent twice': (where) =>
    cookies(
      `${cookieName(where)}=${everybody.sessions[where].fresh}; ${cookieName(where)}=${'A'.repeat(43)}`,
    ),
  'no Sec-Fetch-Site': (where) => ({ cookie: everybody.sessions[where].fresh, site: null }),
};

/** The session's own token, from a page of it. */
const csrfOf = async (where: Where, options: AdminRequestOptions): Promise<string> => {
  const page = await (await ask(where, { method: 'GET', path: '/admin/status' }, options)).text();
  const csrf = /name="csrf" value="([0-9a-f]{64})"/.exec(page)?.[1];
  if (csrf === undefined) throw new Error('the Status page carried no token');
  return csrf;
};

describe.each(WHERE)('signed in on the %s listener', (where) => {
  it.each(Object.entries(LIMITED))(
    '%s reads the pages as today, and with its own token and no fresh passkey check changes nothing',
    async (_who, made) => {
      const options = made(where);
      const csrf = await csrfOf(where, options);
      const before = everythingKept();
      for (const route of ASKED) {
        if (route.decision.is === 'open' || !isHere(where, route)) continue;
        const { decision } = route;
        const form = decision.is === 'change' ? { csrf, ...decision.fields } : { csrf };
        const answer = await keepingSessions(() =>
          ask(where, route, { ...options, ...(route.method === 'POST' ? { form } : {}) }),
        );
        const text = await answer.text();
        if (decision.is === 'page') {
          expect(answer.status, route.key).toBe(200);
          if (!decision.namesARider) namesNobody(text, route.key);
        } else if (decision.is === 'redirect') {
          expect(answer.headers.get('location'), route.key).toBe('/admin/status');
        } else if (decision.is === 'change') {
          expect(answer.status, route.key).toBe(403);
          namesNobody(text, route.key);
        } else {
          namesNobody(text, route.key);
        }
      }
      expect(everythingKept()).toBe(before);
    },
  );

  it('the control: the owner, with a confirmed passkey just used, is shown the riders the pages name', async () => {
    const options = { cookie: everybody.sessions[where].fresh };
    const shown = async (path: string): Promise<string> => {
      const answer = await ask(where, { method: 'GET', path }, options);
      expect(answer.status, path).toBe(200);
      return answer.text();
    };
    expect(await shown('/admin/accounts')).toContain(PENDING_NAME);
    expect(await shown('/admin/rooms')).toContain(HOST_NAME);
  });
});

describe('past a limit (#5122, ADR 0069 D-4)', () => {
  it('each sign-in form answers 429 whatever it carries, a good code included, and so does a passkey check', async () => {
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
    const callers = [
      {},
      ...Object.values(NOT_SIGNED_IN).map((of) => of('tunnel')),
      ...Object.values(LIMITED).map((of) => of('tunnel')),
      { cookie: everybody.sessions.tunnel.fresh },
      { host: `localhost:${String(PORT)}`, cookie: everybody.sessions.loopback.fresh },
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
      routes: [...ROUTES, probe('/admin/probe'), probe('/setup/probe')],
    });
    const missing = await whole(await adminBrowser(handler).send('GET', '/no-such-page'));
    const local = adminBrowser(handler, { loopback: PORT });
    for (const path of ['/admin/probe', '/setup/probe']) {
      expect(await whole(await adminBrowser(handler).send('GET', path)), path).toEqual(missing);
      // The control: it is in the table, and another listener finds it there.
      expect((await local.send('GET', path)).status, path).toBe(200);
    }
  });

  /** An admin layer that calls `route` in-process for `as`, whatever client the request came from. */
  const dispatching = (route: Route, as: ClientInfo): Admin => ({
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
      if (route.admin !== 'read' && route.admin !== 'change') continue;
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
