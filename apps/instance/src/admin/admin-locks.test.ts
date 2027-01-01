// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The locks on the admin pages (#5122, ADR 0130 D-2.5 to D-2.9, D-6), in the
 * parts `every-route.test.ts` does not ask: the passkey check for reading from
 * its challenge to the page it goes back to, a passkey followed from its
 * enrolment to its confirmation, the admin listener's own name and the way in
 * again for an owner whose passkey was made at `localhost`, and the passkey id
 * the operator log keeps and shows nobody.
 *
 * Everything is asked through the real handler and read back through a store
 * of its own. The authenticator is a software one: no real passkey in a real
 * browser is claimed here.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';

import { sha256Hex } from '../auth/crypto.ts';
import { TEST_ADMIN_HOST } from '../auth/identity-testing.ts';
import { startModerationWorld, type ModerationWorld } from '../moderation/moderation-testing.ts';
import {
  adminAddressNew,
  adminCode,
  adminPasskeysConfirm,
  adminPasskeysRevoke,
} from '../operator/commands.ts';
import { runCommand } from '../operator/run.ts';
import { ROUTES } from '../routes.ts';
import { openDatabase } from '../store/node-sqlite.ts';
import { LOOPBACK_COOKIE, READ_CHECK_SECONDS } from './admin.ts';
import { ADMIN_ROUTES } from './admin-routes.ts';
import {
  adminBrowser,
  behindTheSwitch,
  cookieOf,
  csrfOnPage,
  handlerOver,
  passkeySessionOn,
  steppedUpForm,
  type AdminBrowser,
  type CeremonyOptions,
  type PasskeySession,
} from './admin-testing.ts';
import { adminHostLabel, newAdminHostLabel } from './host.ts';
import { ADMIN_CHALLENGE_SECONDS } from './step-up.ts';
import type { Bend } from './webauthn-testing.ts';

const PORT = 8788;

const worlds: ModerationWorld[] = [];
afterEach(async () => {
  await Promise.all(worlds.splice(0).map((each) => each.close()));
});

async function world(
  config: NonNullable<Parameters<typeof startModerationWorld>[0]>['config'] = {},
): Promise<ModerationWorld> {
  const made = await startModerationWorld({
    admin: { loopbackPort: PORT },
    registration: 'approval',
    config: { registration: 'approval', ...config },
    unsynced: true,
  });
  worlds.push(made);
  return made;
}

const paths = (made: ModerationWorld) => ({ database: made.path, blobs: `${made.path}.blobs` });
const clockOf = (made: ModerationWorld) => () => new Date(made.clock.ms);
const onServer = (made: ModerationWorld, name = TEST_ADMIN_HOST): AdminBrowser =>
  adminBrowser(made.instance.handler, { loopback: PORT, name });

const rowOf = (made: ModerationWorld, token: string) =>
  made.freshRead(async (store) => store.findAdminSession(await sha256Hex(token)));

/** Each statement run on the world's file, over a connection of its own. */
function inFile(
  made: ModerationWorld,
  statement: string,
  ...values: (string | number)[]
): unknown[] {
  const database = openDatabase(made.path);
  try {
    return database.prepare(statement).all(...values);
  } finally {
    database.close();
  }
}

interface LogRow {
  readonly source: string;
  readonly action: string;
  readonly detail: string | null;
  readonly outcome: string;
  readonly passkey_id: string | null;
}
const logOf = (made: ModerationWorld, action: string): LogRow[] =>
  inFile(
    made,
    'select source, action, detail, outcome, passkey_id from operator_log where action = ? order by id',
    action,
  ) as LogRow[];

/** `minutes` go by with the session in use all along: it lives, and its passkey does not answer. */
async function inUseFor(
  made: ModerationWorld,
  browser: AdminBrowser,
  token: string,
  seconds: number,
): Promise<void> {
  for (let left = seconds; left > 0; left -= 600) {
    made.clock.ms += Math.min(left, 600) * 1000;
    expect((await browser.send('GET', '/admin/status', { cookie: token })).status).toBe(200);
  }
}

/** A read check's challenge for this session. */
async function readOptions(browser: AdminBrowser, token: string): Promise<CeremonyOptions> {
  const answer = await browser.send('POST', '/admin/read-check/options', {
    cookie: token,
    form: { csrf: await csrfOnPage(browser, token, '/admin/status') },
  });
  expect(answer.status, await answer.clone().text()).toBe(200);
  return (await answer.json()) as CeremonyOptions;
}

/** The form the page's script posts for a read check, answered by `session`'s authenticator. */
async function readForm(
  browser: AdminBrowser,
  session: PasskeySession,
  options: { readonly bend?: Bend; readonly asked?: CeremonyOptions } = {},
): Promise<Record<string, string>> {
  const asked = options.asked ?? (await readOptions(browser, session.token));
  const made = await session.authenticator.assert(
    { rpId: asked.rpId, origin: browser.origin, challenge: asked.challenge },
    options.bend,
  );
  return {
    csrf: await csrfOnPage(browser, session.token, '/admin/status'),
    credential: made.credentialId,
    clientDataJSON: made.clientDataJSON,
    authenticatorData: made.authenticatorData,
    signature: made.signature,
  };
}

/** A confirmed passkey's session whose passkey last answered too long ago. */
async function staleSession(
  made: ModerationWorld,
  browser = onServer(made),
): Promise<PasskeySession> {
  const session = await passkeySessionOn(browser, paths(made), clockOf(made));
  await inUseFor(made, browser, session.token, READ_CHECK_SECONDS);
  return session;
}

const opens = async (browser: AdminBrowser, token: string, path = '/admin/rooms') =>
  (await browser.send('GET', path, { cookie: token })).status;

describe('the passkey check a page that names a rider asks for (ADR 0130 D-6)', () => {
  it('opens for 15 minutes from the sign-in, then asks, and once answered goes back to the page that asked', async () => {
    const made = await world();
    const browser = onServer(made);
    const session = await passkeySessionOn(browser, paths(made), clockOf(made));
    await inUseFor(made, browser, session.token, READ_CHECK_SECONDS - 1);
    expect(await opens(browser, session.token)).toBe(200);
    made.clock.ms += 1000;
    for (const path of ['/admin/log', '/admin/rooms']) {
      const asks = await browser.send('GET', path, { cookie: session.token });
      expect(asks.status, path).toBe(403);
      const said = await asks.text();
      expect(said, path).toContain('<h1>Use your passkey to go on</h1>');
      // Nothing was sent, so nothing is said about a change.
      expect(said, path).not.toContain('Your change');
    }
    const asked = await readOptions(browser, session.token);
    expect(asked.rpId).toBe(TEST_ADMIN_HOST);
    expect(asked).toMatchObject({ allowCredentials: [session.authenticator.credentialId] });
    const form = await readForm(browser, session, { asked });
    const answered = await browser.send('POST', '/admin/read-check', {
      cookie: session.token,
      form,
    });
    expect(answered.status, await answered.clone().text()).toBe(303);
    // The newest page that asked; and what the server kept, not what a browser sent.
    expect(answered.headers.get('location')).toBe('/admin/rooms');
    expect((await rowOf(made, session.token))?.passkeyAnsweredAt).toBe(
      Math.floor(made.clock.ms / 1000),
    );
    expect(await opens(browser, session.token)).toBe(200);
    // Used once.
    const again = await browser.send('POST', '/admin/read-check', { cookie: session.token, form });
    expect(again.status).toBe(400);
    await inUseFor(made, browser, session.token, READ_CHECK_SECONDS);
    expect(await opens(browser, session.token)).toBe(403);
  });

  it('goes to Status when the page that asked is one OYL_INSTANCE_ADMIN_RIDER_PAGES has since switched off (ADR 0130 D-2.10)', async () => {
    const made = await world();
    const browser = onServer(made);
    const session = await staleSession(made, browser);
    expect(await opens(browser, session.token, '/admin/log')).toBe(403);
    await behindTheSwitch('/admin/log', async () => {
      const answer = await browser.send('POST', '/admin/read-check', {
        cookie: session.token,
        form: await readForm(browser, session),
      });
      expect(answer.status).toBe(303);
      expect(answer.headers.get('location')).toBe('/admin/status');
    });
  });

  it('goes to Status when no page asked, and to the page of a decision that could not show who waits', async () => {
    const made = await world();
    const browser = onServer(made);
    const session = await staleSession(made, browser);
    const check = async (): Promise<string | null> => {
      const answer = await browser.send('POST', '/admin/read-check', {
        cookie: session.token,
        form: await readForm(browser, session),
      });
      expect(answer.status).toBe(303);
      return answer.headers.get('location');
    };
    expect(await check()).toBe('/admin/status');

    const waiting = await made.rider('Waiting');
    await inUseFor(made, browser, session.token, READ_CHECK_SECONDS);
    const fields = { athleteId: waiting.athleteId, reason: 'Known to the club' };
    // Its own fresh check makes the change, and does not show anybody on the page it is answered with.
    await made.rider('Still Waiting');
    const approve = await changeFromStatus(
      browser,
      session,
      '/admin/accounts/approve',
      'registration_approve',
      fields,
    ).then(async (answer) => ({ status: answer.status, body: await answer.text() }));
    expect(approve.status).toBe(200);
    expect(approve.body).toContain('Approved.');
    expect(approve.body).toContain('data-passkey="read"');
    expect(approve.body).not.toContain('Still Waiting');
    expect(await opens(browser, session.token, '/admin/log')).toBe(403);
    expect(await opens(browser, session.token, '/admin/accounts')).toBe(403);
    expect(
      await made.freshRead(
        async (store) => (await store.getAthlete(waiting.athleteId))?.registrationState,
      ),
    ).toBe('active');
    expect(await check()).toBe('/admin/accounts');
    // Gone back to once: a later check that no page asked for goes to Status again.
    expect(await check()).toBe('/admin/status');
  });

  it('takes only the answer of the passkey that opened the session, to its own challenge, in time, and naming no page', async () => {
    const made = await world();
    const browser = onServer(made);
    const other = await passkeySessionOn(browser, paths(made), clockOf(made));
    const session = await staleSession(made, browser);
    const post = async (form: Record<string, string>, path = '/admin/read-check') =>
      (await browser.send('POST', path, { cookie: session.token, form })).status;

    // Another confirmed passkey of the same owner.
    const theirs = await readForm(browser, { ...session, authenticator: other.authenticator });
    expect(await post(theirs)).toBe(400);
    // A challenge issued to another session of the same passkey, while this one has its own.
    const { token: second } = await passkeySignInAgain(browser, session);
    const crossed = await readForm(browser, session, { asked: await readOptions(browser, second) });
    await readOptions(browser, session.token);
    expect(await post(crossed)).toBe(400);
    // One field more than an answer has, or an address with more to it.
    const named = await readForm(browser, session);
    expect(await post({ ...named, page: '/admin/log' })).toBe(400);
    expect(await post(await readForm(browser, session), '/admin/read-check?page=/admin/log')).toBe(
      400,
    );
    const csrf = await csrfOnPage(browser, session.token, '/admin/status');
    expect(await post({ csrf, page: '/admin/log' }, '/admin/read-check/options')).toBe(400);
    expect(await post({ csrf }, '/admin/read-check/options?page=/admin/log')).toBe(400);
    // No user verification, another origin, and too late.
    const asked = await readOptions(browser, session.token);
    const elsewhere = await session.authenticator.assert({
      rpId: asked.rpId,
      origin: `http://localhost:${String(PORT)}`,
      challenge: asked.challenge,
    });
    expect(await post({ csrf, credential: elsewhere.credentialId, ...answerOf(elsewhere) })).toBe(
      400,
    );
    const late = await readForm(browser, session);
    made.clock.ms += ADMIN_CHALLENGE_SECONDS * 1000;
    expect(await post(late)).toBe(400);

    expect(await opens(browser, session.token)).toBe(403);
    // The control: the same session, answering as it should.
    expect(await post(await readForm(browser, session))).toBe(303);
    expect(await opens(browser, session.token)).toBe(200);
    await made.admin?.flushRefusals();
    expect(logOf(made, 'admin_refused').map(({ detail }) => detail)).toEqual([
      'read_check,refused=8',
      'read_locked,refused=1',
    ]);
  });

  it('has one live challenge for a session: a newer tab’s replaces the older’s, whose answer does not cost it', async () => {
    const made = await world();
    const browser = onServer(made);
    const session = await staleSession(made, browser);
    const older = await readForm(browser, session);
    const newer = await readForm(browser, session);
    expect(inFile(made, "select purpose from admin_challenge where purpose = 'read'")).toHaveLength(
      1,
    );
    const post = async (form: Record<string, string>) =>
      (await browser.send('POST', '/admin/read-check', { cookie: session.token, form })).status;
    expect(await post(older)).toBe(400);
    expect(await opens(browser, session.token)).toBe(403);
    expect(await post(newer)).toBe(303);
    expect(await opens(browser, session.token)).toBe(200);
    // Once only.
    expect(await post(newer)).toBe(400);
  });

  it('shares its limit of 30 a minute with the checks for a change, whichever used it up', async () => {
    const made = await world();
    const browser = onServer(made);
    const session = await staleSession(made, browser);
    const csrf = await csrfOnPage(browser, session.token, '/admin/status');
    const ask = (path: string, form: Record<string, string>) =>
      browser.send('POST', path, { cookie: session.token, form: { csrf, ...form } });
    const toRead = () => ask('/admin/read-check/options', {});
    const toChange = () => ask('/admin/step-up', { action: 'backup_now' });
    for (const [first, then] of [
      [toChange, toRead],
      [toRead, toChange],
    ] as const) {
      for (let i = 0; i < 30; i += 1) expect((await first()).status, String(i)).toBe(200);
      const refused = await then();
      expect(refused.status).toBe(429);
      if (then === toRead) expect(refused.headers.get('retry-after')).toBe('60');
      expect(await opens(browser, session.token)).toBe(403);
      made.clock.ms += 60_000;
      expect((await then()).status).toBe(200);
      made.clock.ms += 60_000;
    }
    // A minute on, the page opens again.
    const checked = await browser.send('POST', '/admin/read-check', {
      cookie: session.token,
      form: await readForm(browser, session),
    });
    expect(checked.status).toBe(303);
    expect(await opens(browser, session.token)).toBe(200);
  });

  it('counts a page about riders that was refused for want of a check, and tells the owner’s phone of none', async () => {
    const made = await world();
    const browser = onServer(made);
    const session = await staleSession(made, browser);
    const before = await made.freshRead((store) => store.alertActivity(undefined));
    for (let i = 0; i < 3; i += 1) expect(await opens(browser, session.token)).toBe(403);
    inFile(made, 'update admin_passkey set confirmed_at = null returning 1');
    expect(await opens(browser, session.token)).toBe(403);
    // A page that shows nothing about riders opens to both, and is counted for neither.
    expect((await browser.send('GET', '/admin/status', { cookie: session.token })).status).toBe(
      200,
    );
    await made.admin?.flushRefusals();
    expect(logOf(made, 'admin_refused').map(({ detail }) => detail)).toEqual([
      'read_locked,refused=4',
    ]);
    const { marks, ...since } = await made.freshRead((store) => store.alertActivity(before.marks));
    expect(marks.operatorLogId).toBeGreaterThan(before.marks.operatorLogId);
    expect(Object.values(since).every((count) => count === 0)).toBe(true);
  });

  it('is never taken for a change’s check, nor a change’s for it', async () => {
    const made = await world();
    const browser = onServer(made);
    const session = await staleSession(made, browser);
    // A step-up's challenge, answered to the read check.
    const change = await steppedUpForm(
      browser,
      session,
      'backup_now',
      {},
      { page: '/admin/status' },
    );
    expect(
      (await browser.send('POST', '/admin/read-check', { cookie: session.token, form: change }))
        .status,
    ).toBe(400);
    expect(await opens(browser, session.token)).toBe(403);
    // A read check's challenge, answered to a change.
    const read = await readForm(browser, session);
    expect(
      (await browser.send('POST', '/admin/backups', { cookie: session.token, form: read })).status,
    ).toBe(403);
    expect(inFile(made, 'select * from backup_request')).toEqual([]);
    // And no change may be asked for under the read check's name.
    const step = await browser.send('POST', '/admin/step-up', {
      cookie: session.token,
      form: { csrf: await csrfOnPage(browser, session.token, '/admin/status'), action: 'read' },
    });
    expect(step.status).toBe(400);
    // The control: each where it belongs.
    expect(
      (await changeFromStatus(browser, session, '/admin/backups', 'backup_now', {})).status,
    ).toBe(200);
    expect(await opens(browser, session.token)).toBe(403);
  });

  it('is the session’s own: a check, a sign-in or a change elsewhere opens nothing here', async () => {
    const made = await world();
    const browser = onServer(made);
    const session = await staleSession(made, browser);
    const again = await passkeySignInAgain(browser, session);
    expect(await opens(browser, again.token)).toBe(200);
    expect(await opens(browser, session.token)).toBe(403);
    expect(
      (await changeFromStatus(browser, session, '/admin/backups', 'backup_now', {})).status,
    ).toBe(200);
    expect(await opens(browser, session.token)).toBe(403);
    // Two of the same passkey's sessions, both asked: an answer in one opens that one.
    await inUseFor(made, browser, session.token, 1);
    inFile(made, 'update admin_session set passkey_answered_at = 0 returning 1');
    const checked = await browser.send('POST', '/admin/read-check', {
      cookie: again.token,
      form: await readForm(browser, again),
    });
    expect(checked.status).toBe(303);
    expect(await opens(browser, again.token)).toBe(200);
    expect(await opens(browser, session.token)).toBe(403);
    // A clock set back proves nothing either.
    inFile(made, 'update admin_session set passkey_answered_at = 99999999999 returning 1');
    expect(await opens(browser, session.token)).toBe(403);
  });

  it('refuses a passkey whose signature counter did not rise, and says which refusal it was', async () => {
    const made = await world();
    const browser = onServer(made);
    const session = await staleSession(made, browser);
    inFile(made, 'update admin_passkey set sign_count = 1000 returning 1');
    const answer = await browser.send('POST', '/admin/read-check', {
      cookie: session.token,
      form: await readForm(browser, session),
    });
    expect(answer.status).toBe(400);
    expect(await opens(browser, session.token)).toBe(403);
    await made.admin?.flushRefusals();
    expect(logOf(made, 'admin_refused').map(({ detail }) => detail)).toEqual([
      'read_check_counter,refused=1',
      'read_locked,refused=1',
    ]);
  });

  it('opens at most 60 such pages a minute in one session, and says when to try again', async () => {
    const made = await world();
    const browser = onServer(made);
    const session = await passkeySessionOn(browser, paths(made), clockOf(made));
    const other = await passkeySignInAgain(browser, session);
    for (let page = 0; page < 60; page += 1) {
      expect(await opens(browser, session.token, '/admin/log'), String(page)).toBe(200);
    }
    const over = await browser.send('GET', '/admin/rooms', { cookie: session.token });
    expect(over.status).toBe(429);
    expect(over.headers.get('retry-after')).toBe('60');
    // Another session, and a page that names nobody, are not held up.
    expect(await opens(browser, other.token)).toBe(200);
    expect(await opens(browser, session.token, '/admin/status')).toBe(200);
    made.clock.ms += 60_000;
    expect(await opens(browser, session.token)).toBe(200);
  });
});

/** A change with a fresh check of its own, from a session that may read only Status. */
async function changeFromStatus(
  browser: AdminBrowser,
  session: PasskeySession,
  path: string,
  action: string,
  fields: Readonly<Record<string, string>>,
): Promise<Response> {
  const form = await steppedUpForm(browser, session, action, fields, { page: '/admin/status' });
  return browser.send('POST', path, { cookie: session.token, form });
}

/** The assertion's fields as the form names them, but for the credential. */
const answerOf = (made: {
  readonly clientDataJSON: string;
  readonly authenticatorData: string;
  readonly signature: string;
}) => ({
  clientDataJSON: made.clientDataJSON,
  authenticatorData: made.authenticatorData,
  signature: made.signature,
});

/** Another sign-in with the same passkey. */
async function passkeySignInAgain(
  browser: AdminBrowser,
  session: PasskeySession,
): Promise<PasskeySession> {
  const asked = (await (
    await browser.send('POST', '/admin/sign-in/passkey-options', { form: {} })
  ).json()) as CeremonyOptions;
  const made = await session.authenticator.assert({
    rpId: asked.rpId,
    origin: browser.origin,
    challenge: asked.challenge,
  });
  const answer = await browser.send('POST', '/admin/sign-in/passkey', {
    form: { credential: made.credentialId, ...answerOf(made) },
  });
  expect(answer.status, await answer.clone().text()).toBe(303);
  return { ...session, token: cookieOf(answer, browser.cookieName) ?? '' };
}

describe('a passkey, from its enrolment to its confirmation and its end (ADR 0130 D-2.6)', () => {
  it('opens a page that names a rider from the moment the host confirms it, in the session it has, and not one request longer than it is confirmed', async () => {
    const made = await world();
    const browser = onServer(made);
    const session = await passkeySessionOn(browser, paths(made), clockOf(made), { confirm: false });
    const refused = await browser.send('GET', '/admin/rooms', { cookie: session.token });
    expect(refused.status).toBe(403);
    expect(await refused.text()).toContain('This page needs a confirmed passkey.');
    // No check is offered it, and one asked for all the same is refused.
    const options = await browser.send('POST', '/admin/read-check/options', {
      cookie: session.token,
      form: { csrf: await csrfOnPage(browser, session.token, '/admin/status') },
    });
    expect(options.status).toBe(403);
    expect(await options.json()).toEqual({ error: 'not_confirmed' });

    const [passkey] = await made.freshRead((store) => store.listAdminPasskeys());
    await adminPasskeysConfirm(paths(made), passkey?.id ?? '', clockOf(made));
    expect(await opens(browser, session.token)).toBe(200);
    inFile(made, 'update admin_passkey set confirmed_at = null returning 1');
    expect(await opens(browser, session.token)).toBe(403);
    await adminPasskeysRevoke(paths(made), passkey?.id ?? '', clockOf(made));
    expect(await opens(browser, session.token, '/admin/status')).toBe(303);
  });
});

describe('the admin listener’s own name (ADR 0130 D-2.9)', () => {
  it('is `oyl-` and eight letters and digits, made once for an instance and the same after a restart', async () => {
    const drawn = new Set(Array.from({ length: 200 }, () => newAdminHostLabel()));
    expect(drawn.size).toBe(200);
    for (const label of drawn) expect(label).toMatch(/^oyl-[a-z0-9]{8}$/);

    const made = await world();
    inFile(made, 'delete from admin_host returning 1');
    // Two that ask at once agree on one.
    const [one, two] = await Promise.all([
      made.freshRead((store) => adminHostLabel(store, 1)),
      made.freshRead((store) => adminHostLabel(store, 1)),
    ]);
    expect(one).toBe(two);
    const printed = await adminCode(paths(made), clockOf(made), { port: String(PORT) });
    expect(printed.open).toBe(`http://${one}.localhost:${String(PORT)}/admin`);
    // With no such listener there is no address to print.
    expect(await adminCode(paths(made), clockOf(made))).not.toHaveProperty('open');
    // The running instance serves it there, and `localhost` only says how to learn it.
    expect((await onServer(made, `${one}.localhost`).send('GET', '/admin/sign-in')).status).toBe(
      200,
    );
    const old = await onServer(made, 'localhost').send('GET', '/admin/log');
    expect(old.status).toBe(421);
    expect(await old.text()).not.toContain(one);
  });

  it('`admin-address new` gives another, ends that listener’s sessions and no other, and logs neither name', async () => {
    const made = await world();
    const browser = onServer(made);
    const tunnel = adminBrowser(made.instance.handler);
    const here = await passkeySessionOn(browser, paths(made), clockOf(made));
    const there = await passkeySessionOn(tunnel, paths(made), clockOf(made));
    const report = await adminAddressNew(paths(made), {
      now: clockOf(made),
      port: String(PORT),
    });
    expect(report).toMatchObject({ command: 'admin-address new', sessionsEnded: 1 });
    expect(report.name).toMatch(/^oyl-[a-z0-9]{8}\.localhost$/);
    expect(report.name).not.toBe(TEST_ADMIN_HOST);
    expect(report.open).toBe(`http://${report.name}:${String(PORT)}/admin`);
    expect(await rowOf(made, here.token)).toBeUndefined();
    expect(await opens(tunnel, there.token)).toBe(200);
    expect(logOf(made, 'admin_address_changed')).toEqual([
      {
        source: 'cli',
        action: 'admin_address_changed',
        detail: 'sessions_ended=1',
        outcome: 'done',
        passkey_id: null,
      },
    ]);
    // The running instance answers at the new name on its next request, and the old passkey is offered nowhere.
    expect((await browser.send('GET', '/admin/sign-in')).status).toBe(421);
    const moved = onServer(made, report.name);
    const offered = await moved.send('POST', '/admin/sign-in/passkey-options', { form: {} });
    expect(await offered.json()).toMatchObject({ rpId: report.name, allowCredentials: [] });
    // Each listener's Passkeys page says of the old one that it works nowhere, and of the other
    // listener's, which does work there, that it does.
    const passkeysAt = async (at: AdminBrowser, token: string) =>
      (await at.send('GET', '/admin/passkeys', { cookie: token })).text();
    const again = await passkeySessionOn(moved, paths(made), clockOf(made));
    const dead = `This passkey was made for another address, ${TEST_ADMIN_HOST}, and does not work here. Revoke it, and add a new one.`;
    const onMoved = await passkeysAt(moved, again.token);
    expect(onMoved).toContain(dead);
    expect(onMoved).toContain(
      'This passkey works only at the address it was made for, ride.example.',
    );
    const onTunnel = await passkeysAt(tunnel, there.token);
    expect(onTunnel).toContain(dead);
    expect(onTunnel).toContain(
      `This passkey works only at the address it was made for, ${report.name}.`,
    );
  });

  it('is changed by that command alone, which takes `new` and nothing else', async () => {
    const made = await world();
    const said = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    try {
      for (const args of [[], ['old'], ['new', 'oyl-mine1234']]) {
        const code = await runCommand(['admin-address', ...args], {
          database: made.path,
          blobs: `${made.path}.blobs`,
        });
        expect(code, args.join(' ')).not.toBe(0);
      }
    } finally {
      said.mockRestore();
    }
    expect(inFile(made, 'select label from admin_host')).toEqual([{ label: 'oyl-test1234' }]);
  });

  it('an owner whose passkey was made at `localhost` gets in again with a one-time code and adds one', async () => {
    const made = await world();
    const browser = onServer(made);
    const before = await passkeySessionOn(browser, paths(made), clockOf(made));
    // As the passkeys and sessions of the version before are: made for `localhost`.
    inFile(made, `update admin_passkey set rp_id = 'localhost' returning 1`);
    expect(await opens(browser, before.token, '/admin/status')).toBe(303);
    expect(await rowOf(made, before.token)).toBeUndefined();
    const offered = await browser.send('POST', '/admin/sign-in/passkey-options', { form: {} });
    expect(await offered.json()).toMatchObject({ allowCredentials: [] });

    // The guide's steps: a code, the address it prints, Add a passkey, confirm on the host, sign in.
    const session = await passkeySessionOn(browser, paths(made), clockOf(made));
    for (const { path, kind, riderPages } of ADMIN_ROUTES) {
      if (kind === 'page' && riderPages !== true)
        expect(await opens(browser, session.token, path), path).toBe(200);
    }
    const listed = await (
      await browser.send('GET', '/admin/passkeys', { cookie: session.token })
    ).text();
    expect(listed).toContain(
      'This passkey was made for the old address, localhost, and does not work here. Revoke it, and add a new one.',
    );
    // And the old one is revoked from the page.
    const old = (await made.freshRead((store) => store.listAdminPasskeys())).find(
      ({ rpId }) => rpId === 'localhost',
    );
    const gone = await changeFromStatus(
      browser,
      session,
      `/admin/passkeys/${old?.id ?? ''}/revoke`,
      'passkey_revoke',
      { id: old?.id ?? '' },
    );
    expect(gone.status).toBe(303);
    expect(
      (await made.freshRead((store) => store.listAdminPasskeys())).map(({ rpId }) => rpId),
    ).toEqual([TEST_ADMIN_HOST]);
  });

  it('a passkey made for the main address works nowhere once that address has no admin pages, and its row says so', async () => {
    const sentences = [];
    for (const remotePath of [null, 'funnel'] as const) {
      const made = await world({ remotePath });
      const browser = onServer(made);
      await passkeySessionOn(browser, paths(made), clockOf(made));
      inFile(made, `update admin_passkey set rp_id = 'ride.example' returning 1`);
      const session = await passkeySessionOn(browser, paths(made), clockOf(made));
      const page = await browser.send('GET', '/admin/passkeys', { cookie: session.token });
      sentences.push(/This passkey [^<]*ride\.example[^<]*/.exec(await page.text())?.[0]);
    }
    expect(sentences).toEqual([
      'This passkey works only at the address it was made for, ride.example. To sign in here with a passkey, add one here.',
      'This passkey was made for another address, ride.example, and does not work here. Revoke it, and add a new one.',
    ]);
  });
});

describe('which passkey a sign-in used (ADR 0130 D-6)', () => {
  it('is in the operator log for a passkey’s sign-in and for nothing else', async () => {
    const made = await world();
    const browser = onServer(made);
    await passkeySessionOn(browser, paths(made), clockOf(made));
    const [passkey] = await made.freshRead((store) => store.listAdminPasskeys());
    expect(
      logOf(made, 'admin_sign_in').map(({ detail, passkey_id }) => ({ detail, passkey_id })),
    ).toEqual([
      { detail: 'code', passkey_id: null },
      { detail: 'passkey', passkey_id: passkey?.id },
    ]);
    expect(
      inFile(
        made,
        `select 1 from operator_log where passkey_id is not null and action <> 'admin_sign_in'`,
      ),
    ).toEqual([]);
  });

  it('and no route answers it: planted in the log, it is in nothing the owner reads, in the app or on either listener', async () => {
    const PLANTED = 'feedfacecafebeef';
    const made = await world();
    inFile(
      made,
      `insert into operator_log (at, source, actor_athlete_id, action, detail, outcome, passkey_id)
       values (?, 'admin_loopback', ?, 'admin_sign_in', 'passkey', 'done', ?) returning id`,
      Math.floor(made.clock.ms / 1000),
      made.owner.athleteId,
      PLANTED,
    );
    // Nor does the store hand it to a route.
    const kept = await made.freshRead((store) => store.listOperatorLogPage(undefined, 50));
    expect(kept.map(({ action }) => action)).toContain('admin_sign_in');
    expect(JSON.stringify(kept)).not.toContain(PLANTED);
    let logRead = 0;
    for (const route of ROUTES) {
      if (route.method !== 'GET' || route.path.startsWith('/v1/sealed')) continue;
      const path = route.path.replace(/\{[A-Za-z]+\}/g, 'x0');
      const read = await made.as(made.owner, 'GET', path).catch((error: unknown) => {
        // A page or a file is no JSON; what it holds is in the message that says so.
        return { status: 0, body: String(error) };
      });
      const text = JSON.stringify(read.body) ?? '';
      expect(text, path).not.toContain(PLANTED);
      expect(text, path).not.toContain('passkey_id');
      if (path === '/v1/operate/log') {
        // The control: the entry it is in was read.
        expect(text).toContain('"admin_sign_in"');
        logRead += 1;
      }
    }
    expect(logRead).toBe(1);
    for (const browser of [onServer(made), adminBrowser(made.instance.handler)]) {
      const { token } = await passkeySessionOn(browser, paths(made), clockOf(made));
      for (const { path, methods } of ADMIN_ROUTES) {
        if (!methods.includes('GET')) continue;
        const text = await (await browser.send('GET', path, { cookie: token })).text();
        expect(text, path).not.toContain(PLANTED);
        if (path === '/admin/log') expect(text).toContain('Signed in to the admin pages');
      }
    }
  });
});

describe('a restart (ADR 0130 D-2.9)', () => {
  it('changes no session: its cookie, its passkey’s time and the name are the file’s', async () => {
    const made = await world();
    const session = await staleSession(made);
    const before = await rowOf(made, session.token);
    expect(before?.passkeyAnsweredAt).not.toBeNull();
    const over = await handlerOver(made.path, made.clock, { owner: made.owner.device.publicKey });
    try {
      expect(await over.store.adminHost()).toBe('oyl-test1234');
      expect(await over.store.findAdminSession(await sha256Hex(session.token))).toEqual(before);
    } finally {
      await over.close();
    }
    expect(LOOPBACK_COOKIE).toBe('oyl-admin-loopback');
  });
});
