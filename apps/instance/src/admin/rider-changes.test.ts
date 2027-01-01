// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * What the owner changes about one rider (#5119, ADR 0130 D-6, ADR 0132): an
 * account suspended or let back in, its sessions ended, a device revoked. Who
 * is let near the routes is `every-route.test.ts`'s. Here is that a change is
 * made once, to the rider and with the values the passkey answered for; that
 * it is logged, or not made; that the rider is told; and that what the owner
 * types is lost only where the page says so, and kept nowhere.
 */

import { readFileSync } from 'node:fs';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { testDevice, type TestDevice } from '../auth/identity-testing.ts';
import {
  codeOf,
  startModerationWorld,
  type ModerationWorld,
  type Rider,
} from '../moderation/moderation-testing.ts';
import { sealedCall } from '../sealed/sealed-testing.ts';
import { openDatabase } from '../store/node-sqlite.ts';
import type { AdminSeam } from './admin.ts';
import {
  adminBrowser,
  changeOn,
  csrfOnPage,
  passkeySessionOn,
  steppedUpForm,
  type AdminBrowser,
  type AdminRequestOptions,
  type CeremonyOptions,
  type PasskeySession,
} from './admin-testing.ts';
import { suspensionProblem, SUSPENSION_LIMITS } from './rider-changes.ts';
import type { AdminChange } from './step-up.ts';

const PORT = 8788;
const MANY = { limit: 100_000, windowMs: 60_000 };

let worlds: ModerationWorld[] = [];
afterEach(async () => {
  await Promise.all(worlds.map((each) => each.close()));
  worlds = [];
});

async function world(): Promise<ModerationWorld> {
  const made = await startModerationWorld({
    unsynced: true,
    admin: {
      loopbackPort: PORT,
      riderPages: true,
      limits: { perAddress: MANY, overall: MANY, readsPerSession: MANY, stepUpPerSession: MANY },
    },
  });
  worlds.push(made);
  return made;
}

const local = (made: ModerationWorld): AdminBrowser =>
  adminBrowser(made.instance.handler, { loopback: PORT });
const signedIn = (made: ModerationWorld): Promise<PasskeySession> =>
  passkeySessionOn(
    local(made),
    { database: made.path, blobs: `${made.path}.blobs` },
    () => new Date(made.clock.ms),
  );

const inFile = (made: ModerationWorld, sql: string): void => {
  const database = openDatabase(made.path);
  try {
    database.exec(`pragma foreign_keys = off; ${sql}`);
  } finally {
    database.close();
  }
};
const rows = (made: ModerationWorld, sql: string): unknown[] => {
  const database = openDatabase(made.path);
  try {
    return database
      .prepare(sql)
      .all()
      .map((row) => Object.values(row as Record<string, unknown>));
  } finally {
    database.close();
  }
};
/** The operator's entries of the four changes, oldest first. */
const logged = (made: ModerationWorld): unknown[] =>
  rows(
    made,
    `select action, outcome, detail, account_id from operator_log
     where action in ('rider_suspended', 'rider_unsuspended', 'rider_sessions_ended', 'rider_device_revoked') order by id`,
  );
const moderated = (made: ModerationWorld): unknown[] =>
  rows(made, 'select action, target_athlete_id, reason from moderation_log order by id');
const sessionsOf = (made: ModerationWorld, id: string): unknown =>
  (
    rows(
      made,
      `select count(*) from session where athlete_id = '${id}' and revoked_at is null`,
    )[0] as unknown[]
  )[0];

interface Got {
  readonly status: number;
  readonly body: string;
  readonly headers: Headers;
}
const got = async (answer: Response): Promise<Got> => ({
  status: answer.status,
  body: await answer.text(),
  headers: answer.headers,
});
const open = async (made: ModerationWorld, session: PasskeySession, path: string): Promise<Got> =>
  got(await local(made).send('GET', `/admin/riders/${path}`, { cookie: session.token }));

const PATH: Readonly<Partial<Record<AdminChange, string>>> = {
  rider_suspend: 'suspend',
  rider_unsuspend: 'unsuspend',
  rider_end_sessions: 'end-sessions',
  rider_revoke_device: 'revoke-device',
};
type Fields = Readonly<Record<string, string>>;
const change = async (
  made: ModerationWorld,
  session: PasskeySession,
  id: string,
  action: AdminChange,
  fields: Fields,
): Promise<Got> =>
  got(
    await changeOn(local(made), session, `/admin/riders/${id}/${String(PATH[action])}`, action, {
      athleteId: id,
      ...fields,
    }),
  );

/** Hands the pages another seam to the routes than the handler's. */
function throughSeam(made: ModerationWorld, other: (seam: AdminSeam) => AdminSeam): void {
  const admin = made.admin;
  if (admin === undefined) throw new Error('This world has no admin pages.');
  const handle = admin.handle.bind(admin);
  vi.spyOn(admin, 'handle').mockImplementation((request, body, client, seam) =>
    handle(request, body, client, other(seam)),
  );
}

const LAST_DEVICE =
  'This is the account’s last working device, so it cannot be revoked here: the rider could be left with no way in.';

const SUSPENSION: Fields = {
  reportId: '',
  reason: 'Third time this month',
  facts: 'Shouted at riders\nin two rooms',
  decidedOn: 'own_initiative',
  legalGround: '',
  // No `conflict`: a browser sends nothing for a tick box that is not ticked.
  termsGround: 'The rule about other riders',
};

/** What a page says at its top of the change it answers. */
const outcome = (body: string): string =>
  /<p class="[^"]*"[^>]*role="(?:status|alert)"[^>]*>([^<]*)<\/p>/.exec(body)?.[1] ?? '';

const NOT_SURE =
  'The server did not say whether the change was made. The state of the account says it.';

/** A second device of `rider`'s, with a session. */
async function withDevice(made: ModerationWorld, rider: Rider): Promise<TestDevice> {
  const device = await testDevice();
  inFile(
    made,
    `insert into device_key (public_key, athlete_id, added_at) values ('${device.publicKey}', '${rider.athleteId}', 1790000000)`,
  );
  made.clock.ms += 60_000;
  expect((await made.signIn(device)).status).toBe(200);
  return device;
}

async function reported(made: ModerationWorld, about: Rider, by: Rider): Promise<string> {
  const answer = await made.as(by, 'POST', '/v1/reports', {
    athleteId: about.athleteId,
    reason: 'Spam',
  });
  expect(answer.status, JSON.stringify(answer.body)).toBeLessThan(300);
  return String((rows(made, 'select max(id) from report')[0] as unknown[])[0]);
}

/** Answers the check that is asked now, and says where it leads. */
async function checked(made: ModerationWorld, session: PasskeySession): Promise<string | null> {
  const browser = local(made);
  const csrf = await csrfOnPage(browser, session.token, '/admin/status');
  const asked = await browser.send('POST', '/admin/read-check/options', {
    cookie: session.token,
    form: { csrf },
  });
  const { rpId, challenge } = (await asked.json()) as CeremonyOptions;
  const answer = await session.authenticator.assert({ rpId, origin: browser.origin, challenge });
  const done = await browser.send('POST', '/admin/read-check', {
    cookie: session.token,
    form: {
      csrf,
      credential: answer.credentialId,
      clientDataJSON: answer.clientDataJSON,
      authenticatorData: answer.authenticatorData,
      signature: answer.signature,
    },
  });
  return done.headers.get('location');
}

describe('a suspension from the pages about riders (#5119)', () => {
  it('suspends the account, closes the report it answers, tells the rider, and is in both logs', async () => {
    const made = await world();
    const ada = await made.rider('Ada');
    const bea = await made.rider('Bea');
    const session = await signedIn(made);
    const report = await reported(made, ada, bea);
    const rider = await open(made, session, ada.athleteId);
    expect(rider.body).toContain(
      `<a href="/admin/riders/${ada.athleteId}/suspend?report=${report}">Suspend this account for report ${report}</a>`,
    );
    const page = await open(made, session, `${ada.athleteId}/suspend?report=${report}`);
    expect(page.status).toBe(200);
    expect(page.body).toContain(`<input type="hidden" name="reportId" value="${report}">`);
    expect(page.body).toMatch(/value="report" checked/);

    const done = await change(made, session, ada.athleteId, 'rider_suspend', {
      ...SUSPENSION,
      reportId: report,
      decidedOn: 'report',
    });
    expect(done.status).toBe(200);
    expect(outcome(done.body)).toBe(
      `The account is suspended. The rider is signed out everywhere, and is shown your statement. Report ${report} is closed.`,
    );
    // The result is at the top, over the rider's page as it is now.
    expect(done.body.indexOf('The account is suspended.')).toBeLessThan(
      done.body.indexOf('<bdi>Ada</bdi>'),
    );
    expect(done.body).toContain('Lift the suspension');
    expect(done.headers.get('refresh')).toMatch(/^720;/);

    expect(logged(made)).toEqual([['rider_suspended', 'done', null, ada.athleteId]]);
    expect(moderated(made)).toEqual([['suspend', ada.athleteId, 'Third time this month']]);
    expect(rows(made, 'select closed_at is null from report')).toEqual([[0]]);
    expect((await made.as(ada, 'GET', '/v1/auth/session')).status).toBe(401);
    // The rider reads the statement with the way-out session, as after a suspension in the app.
    const leave = await made.call('POST', '/v1/auth/leave-session', {
      body: await ada.device.statement(await made.nonceFor(ada.device)),
    });
    const token = (leave.body as { sessionToken: string }).sessionToken;
    const read = await sealedCall(made, {
      method: 'GET',
      path: '/v1/statements',
      token,
      signer: ada.device.signingKey,
    });
    expect(JSON.stringify(read.body)).toContain('Shouted at riders\\nin two rooms');
    expect(JSON.stringify(read.body)).toContain('The rule about other riders');
    expect(JSON.stringify(read.body)).not.toContain('Third time');

    // And lifted, from the same address.
    const lift = await open(made, session, `${ada.athleteId}/suspend`);
    expect(lift.body).toContain('<h1>Lift a suspension</h1>');
    expect(lift.body).not.toContain('name="facts"');
    const lifted = await change(made, session, ada.athleteId, 'rider_unsuspend', {
      reason: 'It is over',
    });
    expect([lifted.status, outcome(lifted.body)]).toEqual([
      200,
      'The suspension is lifted. The rider can sign in again.',
    ]);
    expect(logged(made).at(-1)).toEqual(['rider_unsuspended', 'done', null, ada.athleteId]);
    expect(moderated(made).at(-1)).toEqual(['unsuspend', ada.athleteId, 'It is over']);
    made.clock.ms += 60_000;
    expect((await made.signIn(ada.device)).status).toBe(200);
  });

  it('shows what is needed to know that it is the right account, and nothing else of the rider', async () => {
    const made = await world();
    const ada = await made.rider('Ada');
    const bea = await made.rider('Bea');
    const report = await reported(made, ada, bea);
    inFile(
      made,
      `insert into recovery_email (athlete_id, address, confirmed_at) values ('${ada.athleteId}', 'ada@example.org', 1);
       insert into athlete_username (athlete_id, username, set_at) values ('${ada.athleteId}', 'ada_the_rider', 1);`,
    );
    const { body } = await open(
      made,
      await signedIn(made),
      `${ada.athleteId}/suspend?report=${report}`,
    );
    for (const shown of [
      '<bdi>Ada</bdi>',
      `<dt>Account id</dt><dd><code>${ada.athleteId}</code></dd>`,
      '<dt>State</dt><dd>Active</dd>',
      `<dt>Answers report</dt><dd>${report}</dd>`,
      'This page closes by itself after 12 minutes. What you type here is not kept until you send it. It is gone when the page closes.',
      'This page closes in less than 2 minutes. Send it now, or copy what you have typed. <a href="/admin/riders/' +
        `${ada.athleteId}/suspend?report=${report}">Start again</a> What you have typed is lost then.`,
    ]) {
      expect(body, shown).toContain(shown);
    }
    // No email, username, device, reporter or what they said.
    for (const kept of ['ada@', 'ada_the', ada.device.publicKey.slice(0, 8), 'Bea', 'Spam']) {
      expect(body, kept).not.toContain(kept);
    }
    expect(body.indexOf('What you type here is not kept')).toBeLessThan(body.indexOf('<textarea'));
  });

  it('is logged and counted each time it is opened, as the rider’s own page is, and a refused one names no report', async () => {
    const made = await world();
    const { athleteId: id } = await made.rider('Ada');
    const session = await signedIn(made);
    const opened = (): unknown[] =>
      rows(
        made,
        `select outcome, detail, account_id from operator_log where action = 'rider_opened' order by id`,
      );
    for (let times = 0; times < 2; times += 1) await open(made, session, `${id}/suspend`);
    expect(opened()).toEqual([
      ['done', 'shown=1', id],
      ['done', 'shown=1', id],
    ]);
    expect(rows(made, 'select riders_shown from admin_session')).toEqual([[2]]);
    await open(made, session, `${id}/suspend?report=77`);
    expect(opened().at(-1)).toEqual(['refused', null, id]);
    expect(rows(made, 'select riders_shown from admin_session')).toEqual([[2]]);
  });

  it('is opened for a report that is open and about that rider, and for no other', async () => {
    const made = await world();
    const ada = await made.rider('Ada');
    const bea = await made.rider('Bea');
    const session = await signedIn(made);
    const report = await reported(made, ada, bea);
    const refused = async (path: string): Promise<void> => {
      const page = await open(made, session, path);
      expect(page.status, path).toBe(404);
      expect(page.body, path).toContain('<h1>There is no such open report</h1>');
      expect(page.body, path).not.toMatch(/Ada|Bea|<textarea/);
    };
    await refused(`${bea.athleteId}/suspend?report=${report}`);
    await refused(`${ada.athleteId}/suspend?report=999`);
    for (const query of ['report=x', 'report=0', `report=${report}&report=2`, 'reason=typed', '']) {
      await refused(`${ada.athleteId}/suspend?${query === '' ? 'report=' : query}`);
    }
    inFile(made, 'update report set closed_at = 5');
    await refused(`${ada.athleteId}/suspend?report=${report}`);
    const missing = await open(made, session, `${'f'.repeat(32)}/suspend`);
    expect(missing.body).toContain('<h1>There is no such account</h1>');
    // The report was closed while the form was being filled in: nothing is changed, and it says so.
    const late = await change(made, session, ada.athleteId, 'rider_suspend', {
      ...SUSPENSION,
      reportId: report,
    });
    expect(late.status).toBe(409);
    expect(outcome(late.body)).toMatch(/^Nothing was changed\. The account or the report has/);
    expect(sessionsOf(made, ada.athleteId)).toBe(1);
  });

  it('asks for the passkey first where the last answer would not last as long as the page, and leads back to it', async () => {
    const made = await world();
    const ada = await made.rider('Ada');
    const session = await signedIn(made);
    const report = await reported(made, ada, await made.rider('Bea'));
    const path = `${ada.athleteId}/suspend?report=${report}`;
    const answered = (ago: number, shown = 0): void =>
      inFile(
        made,
        `update admin_session set passkey_answered_at = ${String(Math.floor(made.clock.ms / 1000) - ago)}, riders_shown = ${String(shown)}`,
      );
    answered(180);
    expect((await open(made, session, path)).status).toBe(200);
    for (const [ago, shown] of [
      [181, 0],
      [0, 199],
      [0, 200],
    ] as const) {
      answered(ago, shown);
      const asks = await open(made, session, path);
      expect(asks.status).toBe(403);
      expect(asks.body).toContain('data-passkey="read"');
      expect(asks.body).not.toMatch(new RegExp(`Ada|${ada.athleteId}|<textarea`));
      expect(await checked(made, session)).toBe(`/admin/riders/${path}`);
      expect((await open(made, session, path)).status).toBe(200);
    }
    // One look-up less, and the form can still be sent after it.
    answered(0, 198);
    expect((await open(made, session, path)).status).toBe(200);
    const sent = await change(made, session, ada.athleteId, 'rider_suspend', SUSPENSION);
    expect(outcome(sent.body)).toMatch(/^The account is suspended\./);
  });

  it('says what is wrong before the passkey is asked for, in the form, and never what was typed', async () => {
    const made = await world();
    const ada = await made.rider('Ada');
    const session = await signedIn(made);
    const browser = local(made);
    const csrf = await csrfOnPage(browser, session.token, '/admin/status');
    const asked = async (action: AdminChange, fields: Fields): Promise<unknown[]> => {
      const answer = await browser.send('POST', '/admin/step-up', {
        cookie: session.token,
        form: { csrf, action, athleteId: ada.athleteId, ...fields },
      });
      const { say } = (await answer.json()) as { say?: string };
      return [answer.status, say];
    };
    const nothing = (what: string): unknown[] => [422, `Nothing was changed. ${what}`];
    const typed = 'typed-words-'.repeat(80);
    for (const [fields, what] of [
      [{ reason: ' ' }, /^Nothing was changed\. The reason /],
      [{ reason: typed.slice(0, 301) }, 'The reason must be at most 300 characters.'],
      [{ facts: '' }, /^Nothing was changed\. The facts /],
      [{ facts: typed.slice(0, 801) }, 'The facts must be at most 800 characters.'],
      [{ legalGround: typed.slice(0, 301) }, 'The law must be at most 300 characters.'],
      [{ termsGround: typed.slice(0, 301) }, 'The terms must be at most 300 characters.'],
      [{ termsGround: '' }, 'Give the law, the terms or both.'],
      [{ decidedOn: 'x' }, /^Nothing was changed\. What it was decided on /],
      [{ conflict: 'maybe' }, 'That form is not whole.'],
      [{ reportId: '1x' }, 'That form is not whole.'],
    ] as const) {
      const [status, say] = await asked('rider_suspend', { ...SUSPENSION, ...fields });
      if (typeof what === 'string') expect([status, say]).toEqual(nothing(what));
      else expect([status, say]).toEqual([422, expect.stringMatching(what)]);
      expect(say).not.toContain('typed-words');
    }
    expect((await asked('rider_unsuspend', { reason: '' }))[0]).toBe(422);
    expect((await asked('rider_suspend', SUSPENSION))[0]).toBe(200);
    // The session's own answer ran out while somebody was typing: the text is still in the form.
    inFile(made, 'update admin_session set passkey_answered_at = null');
    expect(await asked('rider_suspend', SUSPENSION)).toEqual([
      422,
      'Nothing was changed: these pages need your passkey again before they show a rider. Copy what you have typed, go back to that rider’s page and start again.',
    ]);
    expect(logged(made)).toEqual([]);
  });

  it('keeps nothing of what was typed before it is sent: not in the database, a log or an address', async () => {
    const made = await world();
    const ada = await made.rider('Ada');
    const session = await signedIn(made);
    const TYPED = {
      ...SUSPENSION,
      reason: 'planted-reason',
      facts: 'planted-facts',
      legalGround: 'planted-law',
      termsGround: 'planted-terms',
    };
    const files = (): string =>
      ['', '-wal']
        .map((end) => {
          try {
            return readFileSync(`${made.path}${end}`, 'latin1');
          } catch {
            return '';
          }
        })
        .join('');
    // Asked for the passkey, which nobody then answered; and refused for being too long.
    const form = await steppedUpForm(local(made), session, 'rider_suspend', {
      athleteId: ada.athleteId,
      ...TYPED,
    });
    await local(made).send('POST', '/admin/step-up', {
      cookie: session.token,
      form: {
        csrf: form.csrf ?? '',
        action: 'rider_suspend',
        ...TYPED,
        facts: 'planted-'.repeat(200),
      },
    });
    expect(files()).not.toContain('planted-');
    // Sent, and refused: with a passkey's answer for other words.
    const refused = await got(
      await local(made).send('POST', `/admin/riders/${ada.athleteId}/suspend`, {
        cookie: session.token,
        form: { ...form, facts: 'planted-others' },
      }),
    );
    expect(refused.status).toBe(403);
    expect(refused.body).toContain('Nothing was changed');
    expect(refused.body).not.toContain('planted-');
    expect(files()).not.toContain('planted-');
    // The control: sent and made, the statement is what the rider is shown.
    const done = await change(made, session, ada.athleteId, 'rider_suspend', TYPED);
    expect(done.status).toBe(200);
    expect(files()).toContain('planted-facts');
    expect(JSON.stringify(rows(made, 'select * from operator_log'))).not.toContain('planted-');
  });

  it('keeps whether the owner declared a conflict, and takes no tick that the passkey did not answer for', async () => {
    const made = await world();
    const session = await signedIn(made);
    const kept = (): unknown[] =>
      rows(made, 'select moderator_conflict from statement order by log_id');
    const ada = await made.rider('Ada');
    const about = { athleteId: ada.athleteId, ...SUSPENSION };
    const unticked = await steppedUpForm(local(made), session, 'rider_suspend', about);
    const sent = await local(made).send('POST', `/admin/riders/${ada.athleteId}/suspend`, {
      cookie: session.token,
      form: { ...unticked, conflict: 'yes' },
    });
    expect([sent.status, kept()]).toEqual([403, []]);
    await change(made, session, ada.athleteId, 'rider_suspend', SUSPENSION);
    expect(kept()).toEqual([[0]]);
    const { athleteId } = await made.rider('Bea');
    await change(made, session, athleteId, 'rider_suspend', { ...SUSPENSION, conflict: 'yes' });
    expect(kept()).toEqual([[0], [1]]);
  });

  it('writes both logs or neither, and does not suspend without them', async () => {
    const made = await world();
    const ada = await made.rider('Ada');
    const session = await signedIn(made);
    for (const [table, column, left] of [
      ['operator_log', `new.action = 'rider_suspended'`, []],
      // What failed is in the operator log, as for every change of the owner's, and changed nothing.
      ['moderation_log', `new.action = 'suspend'`, [['rider_suspended', 'failed', null, null]]],
    ] as const) {
      inFile(
        made,
        `create trigger no_entry before insert on ${table} when ${column} begin select raise(abort, 'full'); end`,
      );
      const failed = await change(made, session, ada.athleteId, 'rider_suspend', SUSPENSION);
      // Whether it was made is not known to the page, so it says to look, and not that nothing was changed.
      expect([failed.status, outcome(failed.body)], table).toEqual([503, NOT_SURE]);
      expect(failed.body, table).toContain('<bdi>Ada</bdi>');
      expect(failed.body, table).not.toContain('Nothing was changed');
      // The operator's log still has the line of the error, and none of its words.
      expect(made.instance.lines.at(-2), table).toContain('"event":"unhandled"');
      expect(made.instance.lines.join('\n'), table).not.toContain('Third time');
      expect([logged(made), moderated(made), sessionsOf(made, ada.athleteId)], table).toEqual([
        left,
        [],
        1,
      ]);
      inFile(made, 'drop trigger no_entry');
    }
    expect((await made.as(ada, 'GET', '/v1/auth/session')).status).toBe(200);
  });

  it.each([
    ['active', 'The suspension is lifted. The rider can sign in again.'],
    ['pending', 'The suspension is lifted. The account still waits for approval.'],
    [
      'refused',
      'The suspension is lifted. The account was refused, so the rider still cannot sign in.',
    ],
  ])('says after a lift what the account is then: %s', async (state, says) => {
    const made = await world();
    const ada = await made.rider('Ada');
    const session = await signedIn(made);
    await change(made, session, ada.athleteId, 'rider_suspend', SUSPENSION);
    inFile(
      made,
      `update athlete set registration_state = '${state}' where id = '${ada.athleteId}'`,
    );
    const page = await open(made, session, `${ada.athleteId}/suspend`);
    expect(page.body).toContain(
      '<p>The rider can sign in again, unless the account waits for approval or was refused.</p>',
    );
    const lifted = await change(made, session, ada.athleteId, 'rider_unsuspend', {
      reason: 'It is over',
    });
    expect([lifted.status, outcome(lifted.body)]).toEqual([200, says]);
    made.clock.ms += 60_000;
    // What it says is so: a refused account's device is not let in.
    expect((await made.signIn(ada.device)).status === 200).toBe(state !== 'refused');
  });

  it('does not say that nothing was changed when the server’s answer is an error of its own', async () => {
    const made = await world();
    const ada = await made.rider('Ada');
    const session = await signedIn(made);
    throughSeam(made, (seam) => ({
      ...seam,
      dispatch: (...asked) =>
        asked[0] === 'POST'
          ? Promise.resolve(new Response(null, { status: 500 }))
          : seam.dispatch(...asked),
    }));
    for (const [action, fields] of [
      ['rider_suspend', SUSPENSION],
      ['rider_unsuspend', { reason: 'It is over' }],
    ] as const) {
      const failed = await change(made, session, ada.athleteId, action, fields);
      expect([failed.status, outcome(failed.body)], action).toEqual([503, NOT_SURE]);
    }
  });

  it('says that there is no such account when it was erased meanwhile, with no link to its page', async () => {
    const made = await world();
    const session = await signedIn(made);
    for (const [action, fields] of [
      ['rider_suspend', SUSPENSION],
      ['rider_unsuspend', { reason: 'It is over' }],
    ] as const) {
      const { athleteId: id } = await made.rider('Ada');
      const form = await steppedUpForm(local(made), session, action, { athleteId: id, ...fields });
      inFile(made, `delete from athlete where id = '${id}'`);
      const answer = await got(
        await local(made).send('POST', `/admin/riders/${id}/${String(PATH[action])}`, {
          cookie: session.token,
          form,
        }),
      );
      expect(answer.status, action).toBe(404);
      expect(answer.body, action).toContain('<h1>There is no such account</h1>');
      expect(answer.body, action).not.toContain(id);
    }
  });

  it('refuses the owner’s own account and the deputy’s, draws no form for them, and logs the attempt twice', async () => {
    const made = await world();
    const session = await signedIn(made);
    for (const [who, says] of [
      [made.owner, 'This is your own account, so it cannot be suspended.'],
      [made.deputy, 'This account is a moderator’s. It cannot be suspended,'],
    ] as const) {
      const page = await open(made, session, `${who.athleteId}/suspend`);
      expect(page.status).toBe(200);
      expect(page.body).toContain(says);
      expect(page.body).not.toMatch(/<textarea|data-step-up/);
      expect((await open(made, session, who.athleteId)).body).not.toContain('/suspend"');
      for (const action of ['rider_suspend', 'rider_unsuspend'] as const) {
        const fields = action === 'rider_suspend' ? SUSPENSION : { reason: 'It is over' };
        const tried = await change(made, session, who.athleteId, action, fields);
        expect(tried.status).toBe(409);
        expect(outcome(tried.body)).toMatch(/^Nothing was changed\./);
      }
      expect(sessionsOf(made, who.athleteId)).toBe(1);
    }
    expect(logged(made)).toEqual(
      [made.owner, made.deputy].flatMap(({ athleteId }) => [
        ['rider_suspended', 'refused', null, athleteId],
        ['rider_unsuspended', 'refused', null, athleteId],
      ]),
    );
    expect(moderated(made).map((row) => (row as unknown[])[0])).toEqual([
      'refused_suspend',
      'refused_unsuspend',
      'refused_suspend',
      'refused_unsuspend',
    ]);
  });
});

describe('the sessions and the devices of one rider (#5119)', () => {
  it('ends every session of that account and no other, says how many, and is logged', async () => {
    const made = await world();
    const ada = await made.rider('Ada');
    const bea = await made.rider('Bea');
    await withDevice(made, ada);
    // One that ended by itself is not one that the owner ended.
    const idle = await withDevice(made, ada);
    inFile(made, `update session set expires_at = 1 where device_key = '${idle.publicKey}'`);
    const session = await signedIn(made);
    const done = await change(made, session, ada.athleteId, 'rider_end_sessions', {
      why: 'rider_asked',
    });
    expect([done.status, outcome(done.body)]).toEqual([
      200,
      'Every device is signed out. 2 sessions ended.',
    ]);
    expect(logged(made)).toEqual([
      ['rider_sessions_ended', 'done', 'rider_asked,ended=2', ada.athleteId],
    ]);
    expect(done.body).toContain('the rider asked, 2 sessions ended');
    const again = await change(made, session, ada.athleteId, 'rider_end_sessions', {
      why: 'other',
    });
    expect(outcome(again.body)).toBe('Every device is signed out. No session was open.');
    expect(again.body).toContain('another reason, no session ended');
    expect((await made.as(ada, 'GET', '/v1/auth/session')).status).toBe(401);
    expect((await made.as(bea, 'GET', '/v1/auth/session')).status).toBe(200);
    // A device that is still set up signs in again, as the page says.
    made.clock.ms += 60_000;
    expect((await made.signIn(ada.device)).status).toBe(200);
  });

  it('revokes one device for good, signs it out, keeps the other, and the rider’s own list says the operator did', async () => {
    const made = await world();
    const ada = await made.rider('Ada');
    const lost = await withDevice(made, ada);
    const session = await signedIn(made);
    inFile(
      made,
      `insert into recovery_email (athlete_id, address, confirmed_at, bound_by_key) values ('${ada.athleteId}', 'ada@example.org', ${String(Math.floor(made.clock.ms / 1000))}, '${lost.publicKey}');
       insert into recovery_email (athlete_id, address, confirmed_at, bound_by_key) values ('${ada.athleteId}', 'old@example.org', ${String(Math.floor(made.clock.ms / 1000) - 8 * 86_400)}, '${lost.publicKey}')`,
    );
    const done = await change(made, session, ada.athleteId, 'rider_revoke_device', {
      deviceKey: lost.publicKey,
      why: 'device_lost',
    });
    expect([done.status, outcome(done.body)]).toEqual([
      200,
      'The device is revoked. 1 session ended.',
    ]);
    expect(logged(made)).toEqual([
      ['rider_device_revoked', 'done', 'device_lost,ended=1', ada.athleteId],
    ]);
    // An address that is older than 7 days can be the rider's only way back, and stays.
    expect(rows(made, 'select address from recovery_email')).toEqual([['old@example.org']]);
    made.clock.ms += 60_000;
    expect((await made.signIn(lost)).status).not.toBe(200);
    const list = async (query: string): Promise<{ changes: unknown[]; notices: unknown[] }> => {
      const { reply, body } = await sealedCall(made, {
        method: 'GET',
        path: `/v1/auth/account-changes${query}`,
        token: ada.token,
        signer: ada.device.signingKey,
      });
      expect(reply?.status, JSON.stringify(body)).toBe(200);
      return body as { changes: unknown[]; notices: unknown[] };
    };
    const { changes, notices } = await list(
      '?include=username_set&include=key_revoked_by_operator&include=address_cleared_by_operator',
    );
    const revoked = {
      kind: 'key_revoked_by_operator',
      actorKey: null,
      subjectKey: lost.publicKey,
      subjectAddedAt: 1_790_000_000,
      address: null,
    };
    const cleared = {
      kind: 'address_cleared_by_operator',
      actorKey: null,
      subjectKey: null,
      address: null,
    };
    expect(changes).toMatchObject([revoked, cleared]);
    expect(notices).toMatchObject([revoked, cleared]);
    // An app from before it names neither kind, is sent neither, and reads the rest as before.
    expect(await list('')).toMatchObject({ changes: [], notices: [] });
    expect((await list('?include=username_set')).changes).toEqual([]);
    // The rider's copy of their account holds both, and nothing of the owner's.
    const exported = await sealedCall(made, {
      method: 'GET',
      path: '/v1/account/export',
      token: ada.token,
      signer: ada.device.signingKey,
    });
    expect((exported.body as { accountChanges: unknown[] }).accountChanges).toMatchObject([
      { kind: revoked.kind, actorKey: null, subjectKey: lost.publicKey },
      cleared,
    ]);
    expect(JSON.stringify(exported.body)).not.toContain(made.owner.device.publicKey);
  });

  it('of the last two devices, revoked at once, keeps one; and never the last', async () => {
    const made = await world();
    const ada = await made.rider('Ada');
    const second = await withDevice(made, ada);
    const session = await signedIn(made);
    const forms: { readonly by: PasskeySession; readonly form: Fields }[] = [];
    for (const [by, deviceKey] of [
      [session, ada.device.publicKey],
      [await signedIn(made), second.publicKey],
    ] as const) {
      const fields = { athleteId: ada.athleteId, deviceKey, why: 'other' };
      forms.push({ by, form: await steppedUpForm(local(made), by, 'rider_revoke_device', fields) });
    }
    const both = await Promise.all(
      forms.map(async ({ by, form }) =>
        got(
          await local(made).send('POST', `/admin/riders/${ada.athleteId}/revoke-device`, {
            cookie: by.token,
            form,
          }),
        ),
      ),
    );
    expect(both.map(({ status }) => status).sort()).toEqual([200, 409]);
    const refused = both.find(({ status }) => status === 409);
    expect(outcome(refused?.body ?? '')).toMatch(
      /^Nothing was changed\. This is the account’s last working device/,
    );
    expect(
      rows(
        made,
        `select count(*) from device_key where athlete_id = '${ada.athleteId}' and revoked_at is null`,
      ),
    ).toEqual([[1]]);
    expect(logged(made)).toEqual(
      expect.arrayContaining([
        ['rider_device_revoked', 'done', expect.stringMatching(/^other,ended=/), ada.athleteId],
        ['rider_device_revoked', 'refused', 'other', ada.athleteId],
      ]),
    );
    // Its page has no *Revoke* any more, and says why.
    const { body } = await open(made, session, ada.athleteId);
    expect(body).toContain('This is the account’s last working device');
    expect(body).not.toContain('data-step-up="rider_revoke_device"');
  });

  it('revokes no device of another account, and none that is revoked already', async () => {
    const made = await world();
    const ada = await made.rider('Ada');
    const bea = await made.rider('Bea');
    const old = await withDevice(made, ada);
    await withDevice(made, ada);
    await withDevice(made, bea);
    inFile(made, `update device_key set revoked_at = 5 where public_key = '${old.publicKey}'`);
    const session = await signedIn(made);
    for (const deviceKey of [bea.device.publicKey, old.publicKey, 'a'.repeat(64)]) {
      const tried = await change(made, session, ada.athleteId, 'rider_revoke_device', {
        deviceKey,
        why: 'other',
      });
      expect([tried.status, outcome(tried.body)]).toEqual([
        409,
        'Nothing was changed. That device is revoked already, or is not this account’s.',
      ]);
    }
    expect((await made.as(bea, 'GET', '/v1/auth/session')).status).toBe(200);
    expect(rows(made, 'select count(*) from device_key where revoked_at is not null')).toEqual([
      [1],
    ]);
  });

  it('lets the owner end a deputy’s sessions and revoke their device, and does not point to a Suspend that is not there', async () => {
    const made = await world();
    const session = await signedIn(made);
    const { deputy } = made;
    const revoke = (deviceKey: string): Promise<Got> =>
      change(made, session, deputy.athleteId, 'rider_revoke_device', { deviceKey, why: 'other' });
    const page = await open(made, session, deputy.athleteId);
    expect(page.body).toContain(`<p>${LAST_DEVICE}</p>`);
    expect(page.body).not.toContain('use Suspend');
    const last = await revoke(deputy.device.publicKey);
    expect([last.status, outcome(last.body)]).toEqual([409, `Nothing was changed. ${LAST_DEVICE}`]);
    const second = await withDevice(made, deputy);
    expect((await revoke(second.publicKey)).status).toBe(200);
    const ended = await change(made, session, deputy.athleteId, 'rider_end_sessions', {
      why: 'other',
    });
    expect([ended.status, sessionsOf(made, deputy.athleteId)]).toEqual([200, 0]);
    // The control: a rider's page offers Suspend, and says so; a suspended one's does not.
    const ada = await made.rider('Ada');
    expect((await open(made, session, ada.athleteId)).body).toContain(
      `<p>${LAST_DEVICE} To stop the account, use Suspend.</p>`,
    );
    const suspended = await change(made, session, ada.athleteId, 'rider_suspend', SUSPENSION);
    expect(suspended.body).toContain(`<p>${LAST_DEVICE}</p>`);
  });

  it('revokes a device that was added in the app, with a link code', async () => {
    const made = await world();
    const ada = await made.rider('Ada');
    const minted = await made.as(ada, 'POST', '/v1/auth/link-codes');
    expect(minted.status, JSON.stringify(minted.body)).toBeLessThan(300);
    const added = await testDevice();
    const linkCode = (minted.body as { linkCode: string }).linkCode;
    const linked = await made.call('POST', '/v1/auth/link', {
      body: {
        ...(await added.statement(await made.nonceFor(added), { purpose: 'oyl-link-v1' })),
        linkCode,
      },
    });
    expect(linked.status, JSON.stringify(linked.body)).toBe(200);
    made.clock.ms += 60_000;
    expect((await made.signIn(added)).status).toBe(200);
    // A device names its key first of all here, and one in any other spelling goes no further.
    for (const publicKey of [
      added.publicKey.toUpperCase(),
      added.publicKey.slice(1),
      'g'.repeat(64),
    ]) {
      expect((await made.call('POST', '/v1/auth/challenge', { body: { publicKey } })).status).toBe(
        400,
      );
    }
    // Every key there is came by a sign-in or that link, and has the form the route takes.
    for (const [key] of rows(made, 'select public_key from device_key') as [string][]) {
      expect(key).toMatch(/^[0-9a-f]{64}$/);
    }
    const session = await signedIn(made);
    const { body } = await open(made, session, ada.athleteId);
    expect(body).toContain(`<input type="hidden" name="deviceKey" value="${added.publicKey}">`);
    const done = await change(made, session, ada.athleteId, 'rider_revoke_device', {
      deviceKey: added.publicKey,
      why: 'other',
    });
    expect([done.status, outcome(done.body)]).toEqual([
      200,
      'The device is revoked. 1 session ended.',
    ]);
    made.clock.ms += 60_000;
    expect((await made.signIn(added)).status).not.toBe(200);
  });

  it('refuses both on the owner’s own account, and draws neither form there', async () => {
    const made = await world();
    await withDevice(made, made.owner);
    const session = await signedIn(made);
    const id = made.owner.athleteId;
    const { body } = await open(made, session, id);
    expect(body).toContain(
      'This is your own account. End its sessions or revoke a device in the app.',
    );
    expect(body).not.toMatch(/data-step-up="rider_(end|revoke)/);
    for (const [action, fields] of [
      ['rider_end_sessions', {}],
      ['rider_revoke_device', { deviceKey: made.owner.device.publicKey }],
    ] as const) {
      const tried = await change(made, session, id, action, { why: 'other', ...fields });
      expect(tried.status).toBe(409);
      expect(outcome(tried.body)).toMatch(/^Nothing was changed\. This is your own account\./);
    }
    expect(sessionsOf(made, id)).toBe(2);
    expect(logged(made)).toEqual([
      ['rider_sessions_ended', 'refused', 'other', id],
      ['rider_device_revoked', 'refused', 'other', id],
    ]);
  });

  it('is not made where it cannot be logged', async () => {
    const made = await world();
    const ada = await made.rider('Ada');
    const lost = await withDevice(made, ada);
    const session = await signedIn(made);
    inFile(
      made,
      `create trigger no_entry before insert on operator_log when new.action in ('rider_sessions_ended', 'rider_device_revoked') begin select raise(abort, 'full'); end`,
    );
    for (const [action, fields] of [
      ['rider_end_sessions', {}],
      ['rider_revoke_device', { deviceKey: lost.publicKey }],
    ] as const) {
      const failed = await change(made, session, ada.athleteId, action, {
        why: 'other',
        ...fields,
      }).catch(() => undefined);
      expect(failed?.status ?? 500, action).toBeGreaterThanOrEqual(500);
    }
    expect(sessionsOf(made, ada.athleteId)).toBe(2);
    expect(rows(made, 'select count(*) from device_key where revoked_at is not null')).toEqual([
      [0],
    ]);
    expect(rows(made, 'select count(*) from account_change')).toEqual([[0]]);
  });
});

describe('each of the four (#5119, ADR 0069 D-4)', () => {
  it('takes one passkey answer, once, made for that change, that rider and those words, in that session', async () => {
    const made = await world();
    const ada = await made.rider('Ada');
    const bea = await made.rider('Bea');
    const lost = await withDevice(made, ada);
    const other = await withDevice(made, bea);
    const session = await signedIn(made);
    const second = await signedIn(made);
    const changes: readonly (readonly [AdminChange, Fields, Fields])[] = [
      ['rider_suspend', SUSPENSION, { facts: 'Something else' }],
      ['rider_unsuspend', { reason: 'It is over' }, { reason: 'It is not' }],
      ['rider_end_sessions', { why: 'other' }, { why: 'device_lost' }],
      [
        'rider_revoke_device',
        { why: 'other', deviceKey: lost.publicKey },
        { deviceKey: other.publicKey },
      ],
    ];
    const post = async (
      id: string,
      action: AdminChange,
      form: Fields,
      options: AdminRequestOptions = {},
    ): Promise<Got> =>
      got(
        await local(made).send('POST', `/admin/riders/${id}/${String(PATH[action])}`, {
          cookie: session.token,
          form,
          ...options,
        }),
      );
    const kept = (): string =>
      JSON.stringify([
        rows(made, 'select * from athlete'),
        rows(made, 'select * from session'),
        rows(made, 'select * from device_key'),
        rows(made, 'select * from account_change'),
        moderated(made),
      ]);
    for (const [action, fields, otherwise] of changes) {
      const about = { athleteId: ada.athleteId, ...fields };
      const made1 = (): Promise<Record<string, string>> =>
        steppedUpForm(local(made), session, action, about);
      const before = kept();
      const { csrf } = await made1();
      // None, for other words, for another rider, for another change, and in another session.
      const tries: readonly (readonly [string, () => Promise<Got>])[] = [
        ['no answer', () => post(ada.athleteId, action, { csrf: csrf ?? '', ...about })],
        [
          'other words',
          async () => post(ada.athleteId, action, { ...(await made1()), ...otherwise }),
        ],
        ['another rider’s address', async () => post(bea.athleteId, action, await made1())],
        [
          'another rider',
          async () => post(bea.athleteId, action, { ...(await made1()), athleteId: bea.athleteId }),
        ],
        ...changes
          .filter(([each]) => each !== action)
          .map(
            ([each, its]) =>
              [
                `an answer for ${each}`,
                async () => {
                  const proof = await steppedUpForm(local(made), session, each, {
                    athleteId: ada.athleteId,
                    ...its,
                  });
                  for (const name of Object.keys(its)) delete proof[name];
                  return post(ada.athleteId, action, { ...proof, ...about });
                },
              ] as const,
          ),
        [
          'another session',
          async () =>
            post(
              ada.athleteId,
              action,
              {
                ...(await made1()),
                csrf: await csrfOnPage(local(made), second.token, '/admin/status'),
              },
              { cookie: second.token },
            ),
        ],
        [
          'another site',
          async () => post(ada.athleteId, action, await made1(), { site: 'cross-site' }),
        ],
        [
          'the session it is not of, by its token',
          async () => post(ada.athleteId, action, { ...(await made1()), csrf: 'f'.repeat(64) }),
        ],
      ];
      for (const [what, run] of tries) {
        const refused = await run();
        // A form whose rider is not its address's is not whole.
        expect(refused.status, `${action}: ${what}`).toBe(
          what === 'another rider’s address' ? 400 : 403,
        );
        expect(kept(), `${action}: ${what}`).toBe(before);
      }
      // The control: it is made once, and the same answer again makes nothing.
      const form = await made1();
      expect((await post(ada.athleteId, action, form)).status, action).toBe(200);
      const after = kept();
      expect(after, action).not.toBe(before);
      expect((await post(ada.athleteId, action, form)).status, action).toBe(403);
      expect(kept(), action).toBe(after);
      if (action === 'rider_unsuspend') {
        made.clock.ms += 60_000;
        expect((await made.signIn(ada.device)).status).toBe(200);
      }
    }
  });

  it('says what came of it also where the rider’s page cannot be drawn after it', async () => {
    const made = await world();
    const ada = await made.rider('Ada');
    const lost = await withDevice(made, ada);
    const session = await signedIn(made);
    // Every page about a rider needs its entry, and there is room for none.
    const noPage = (action: AdminChange): void =>
      inFile(
        made,
        `create trigger no_page before insert on operator_log when new.action = 'rider_opened' begin select raise(abort, '${action}'); end`,
      );
    for (const [action, fields, says] of [
      [
        'rider_revoke_device',
        { why: 'other', deviceKey: lost.publicKey },
        'The device is revoked. 1 session ended.',
      ],
      ['rider_end_sessions', { why: 'other' }, 'Every device is signed out. 1 session ended.'],
      [
        'rider_suspend',
        SUSPENSION,
        'The account is suspended. The rider is signed out everywhere, and is shown your statement.',
      ],
      ['rider_unsuspend', { reason: 'It is over' }, 'The suspension is lifted.'],
    ] as const) {
      noPage(action);
      const done = await change(made, session, ada.athleteId, action, fields);
      expect([done.status, outcome(done.body)], action).toEqual([200, says]);
      expect(done.body, action).toContain(
        `<a href="/admin/riders/${ada.athleteId}">Go back to that rider’s page</a>`,
      );
      expect(done.body, action).not.toMatch(
        /<bdi>Ada|could not be read|Nothing was changed|data-passkey/,
      );
      inFile(made, 'drop trigger no_page');
    }
    expect(logged(made)).toHaveLength(4);
    // And what was refused is said as well, with no page to draw it on.
    noPage('rider_unsuspend');
    const refused = await change(made, session, ada.athleteId, 'rider_unsuspend', {
      reason: 'It is over',
    });
    expect([refused.status, outcome(refused.body)]).toEqual([
      409,
      expect.stringMatching(/^Nothing was changed\. /),
    ]);
  });

  it('says what came of it also when the account was erased just after it, and leads to Riders', async () => {
    const made = await world();
    const { athleteId: id } = await made.rider('Ada');
    const session = await signedIn(made);
    throughSeam(made, (seam) => ({
      ...seam,
      riders: async (method, path, ...asked) => {
        const answer = await seam.riders(method, path, ...asked);
        if (path.includes('end-sessions')) inFile(made, `delete from athlete where id = '${id}'`);
        return answer;
      },
    }));
    const done = await change(made, session, id, 'rider_end_sessions', { why: 'other' });
    expect([done.status, outcome(done.body)]).toEqual([
      200,
      'Every device is signed out. 1 session ended.',
    ]);
    expect(done.body).toContain('<a href="/admin/riders">Go to Riders</a>');
    expect(done.body).not.toContain(id);
  });

  it('says what came of it also where the rider’s page may not be shown after it, with the passkey check that leads there', async () => {
    const made = await world();
    const ada = await made.rider('Ada');
    const session = await signedIn(made);
    const form = await steppedUpForm(local(made), session, 'rider_end_sessions', {
      athleteId: ada.athleteId,
      why: 'other',
    });
    // Another page of the session closes, and takes its answer away, just after the change.
    inFile(
      made,
      `create trigger closed after insert on operator_log when new.action = 'rider_sessions_ended'
       begin update admin_session set passkey_answered_at = null; end`,
    );
    const done = await got(
      await local(made).send('POST', `/admin/riders/${ada.athleteId}/end-sessions`, {
        cookie: session.token,
        form,
      }),
    );
    expect(done.status).toBe(200);
    expect(outcome(done.body)).toBe('Every device is signed out. 1 session ended.');
    expect(done.body).toContain('data-passkey="read"');
    expect(done.body).not.toMatch(/Ada|could not be read|Nothing was changed/);
    expect(await checked(made, session)).toBe(`/admin/riders/${ada.athleteId}`);
    expect(logged(made)).toHaveLength(1);
  });

  it('is the owner’s alone in the app’s own routes too: a deputy who suspends there is not the admin pages', async () => {
    const made = await world();
    const ada = await made.rider('Ada');
    for (const by of [made.deputy, ada]) {
      const { reply, body } = await sealedCall(made, {
        method: 'POST',
        path: `/admin-data/riders/${ada.athleteId}/end-sessions`,
        body: { id: ada.athleteId, why: 'other' },
        token: by.token,
        signer: by.device.signingKey,
      });
      expect([reply?.status, codeOf(body)]).toEqual([404, 'not_found']);
    }
    expect(logged(made)).toEqual([]);
  });
});

describe('a decision that another one overtook (#5119)', () => {
  const STALE =
    'Nothing was changed. The account or the report has changed since you opened that page, or the account is a moderator’s.';

  it('of two suspensions sent at once, and of two lifts, makes one', async () => {
    const made = await world();
    const ada = await made.rider('Ada');
    // Two sign-ins: one holds one unanswered change at most.
    const sessions = [await signedIn(made), await signedIn(made)];
    for (const [action, fields, word] of [
      ['rider_suspend', SUSPENSION, 'rider_suspended'],
      ['rider_unsuspend', { reason: 'It is over' }, 'rider_unsuspended'],
    ] as const) {
      const before = [moderated(made).length, logged(made).length] as const;
      const form = { athleteId: ada.athleteId, ...fields };
      const forms: { readonly token: string; readonly form: Fields }[] = [];
      for (const by of sessions) {
        forms.push({ token: by.token, form: await steppedUpForm(local(made), by, action, form) });
      }
      const both = await Promise.all(
        forms.map(async (each) =>
          got(
            await local(made).send(
              'POST',
              `/admin/riders/${ada.athleteId}/${String(PATH[action])}`,
              {
                cookie: each.token,
                form: each.form,
              },
            ),
          ),
        ),
      );
      expect(both.map(({ status }) => status).sort(), action).toEqual([200, 409]);
      expect(outcome(both.find(({ status }) => status === 409)?.body ?? ''), action).toBe(STALE);
      // One decision, one statement; the try that lost is in the operator's log alone.
      expect(moderated(made).length, action).toBe(before[0] + 1);
      expect(logged(made).slice(before[1]).sort(), action).toEqual([
        [word, 'done', null, ada.athleteId],
        [word, 'refused', null, ada.athleteId],
      ]);
      expect(rows(made, 'select count(*) from statement'), action).toEqual([[1]]);
    }
  });

  it('says that it answers a report only where it suspends', async () => {
    const made = await world();
    const ada = await made.rider('Ada');
    const report = await reported(made, ada, await made.rider('Bea'));
    const session = await signedIn(made);
    const page = `${ada.athleteId}/suspend?report=${report}`;
    expect((await open(made, session, page)).body).toContain('<dt>Answers report</dt>');
    await change(made, session, ada.athleteId, 'rider_suspend', SUSPENSION);
    const lift = (await open(made, session, page)).body;
    expect(lift).toContain('<h1>Lift a suspension</h1>');
    expect(lift).not.toContain('Answers report');
  });

  it('suspends nobody for a report that was closed, or that is about somebody else, by the time it is sent', async () => {
    const made = await world();
    const ada = await made.rider('Ada');
    const bea = await made.rider('Bea');
    const session = await signedIn(made);
    const closed = await reported(made, ada, bea);
    expect((await open(made, session, `${ada.athleteId}/suspend?report=${closed}`)).status).toBe(
      200,
    );
    inFile(
      made,
      `update report set closed_at = 1, outcome = 'dismiss_report' where id = ${closed}`,
    );
    const other = await reported(made, bea, ada);
    for (const reportId of [closed, other, '999']) {
      const answer = await change(made, session, ada.athleteId, 'rider_suspend', {
        ...SUSPENSION,
        reportId,
      });
      expect([answer.status, outcome(answer.body)], reportId).toEqual([409, STALE]);
      expect(logged(made).at(-1), reportId).toEqual([
        'rider_suspended',
        'refused',
        null,
        ada.athleteId,
      ]);
    }
    expect(moderated(made)).toEqual([]);
    expect(rows(made, 'select suspended_at from athlete where suspended_at is not null')).toEqual(
      [],
    );
    expect(rows(made, `select closed_at from report where id = ${other}`)).toEqual([[null]]);
    expect((await made.as(ada, 'GET', '/v1/auth/session')).status).toBe(200);
  });

  it('tells the owner’s phone of none of the four, made or refused', async () => {
    const made = await world();
    const ada = await made.rider('Ada');
    const lost = await withDevice(made, ada);
    const session = await signedIn(made);
    const before = await made.freshRead((store) => store.alertActivity(undefined));
    for (const [action, fields] of [
      ['rider_end_sessions', { why: 'other' }],
      ['rider_revoke_device', { why: 'device_lost', deviceKey: lost.publicKey }],
      ['rider_suspend', SUSPENSION],
      ['rider_unsuspend', { reason: 'It is over' }],
    ] as const) {
      expect((await change(made, session, ada.athleteId, action, fields)).status, action).toBe(200);
    }
    expect(
      (await change(made, session, ada.athleteId, 'rider_unsuspend', { reason: 'Again' })).status,
    ).toBe(409);
    expect(logged(made)).toHaveLength(5);
    const { marks, ...since } = await made.freshRead((store) => store.alertActivity(before.marks));
    expect(marks.operatorLogId).toBeGreaterThan(before.marks.operatorLogId);
    expect(Object.entries(since).filter(([, count]) => count !== 0)).toEqual([]);
  });
});

it('a text as long as its field takes is right, by characters and not by their bytes', () => {
  const fields = {
    ...SUSPENSION,
    conflict: 'no',
    reason: '\u{1F6B2}'.repeat(SUSPENSION_LIMITS.reason),
    facts: 'é'.repeat(SUSPENSION_LIMITS.facts),
  };
  expect(suspensionProblem('rider_suspend', fields, 1_790_000_000_000)).toBeNull();
  expect(
    suspensionProblem('rider_suspend', { ...fields, facts: `${fields.facts}é` }, 1_790_000_000_000),
  ).toBe('Nothing was changed. The facts must be at most 800 characters.');
});
