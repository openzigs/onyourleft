// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * One rider's page and *Show* (#5119, ADR 0130 D-6, D-7, ADR 0132): what the
 * page holds, that an email address is in one answer and no other, and where a
 * passkey check leads back to. Who is let near it is `every-route.test.ts`'s,
 * and that it holds one rider alone `store/rider-admin.test.ts`'s.
 */

import { afterEach, describe, expect, it } from 'vitest';

import { startModerationWorld, type ModerationWorld } from '../moderation/moderation-testing.ts';
import { EMAILS_AN_HOUR } from '../store/one-rider.ts';
import { openDatabase } from '../store/node-sqlite.ts';
import {
  adminBrowser,
  changeOn,
  passkeySessionOn,
  steppedUpForm,
  type AdminBrowser,
  type CeremonyOptions,
  type PasskeySession,
} from './admin-testing.ts';
import { moderationText } from './rider-page.ts';
import { riderText } from './rider-pages.ts';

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

/** Statements on the database file, on a connection of their own that holds them to nothing. */
function inFile(made: ModerationWorld, sql: string): void {
  const database = openDatabase(made.path);
  try {
    database.exec(`pragma foreign_keys = off; pragma ignore_check_constraints = on; ${sql}`);
  } finally {
    database.close();
  }
}
const entries = (made: ModerationWorld): unknown[] => {
  const database = openDatabase(made.path);
  try {
    return database
      .prepare(
        `select action, outcome, account_id from operator_log where action glob 'rider*_*' order by id`,
      )
      .all()
      .map((row) => Object.values(row as Record<string, unknown>));
  } finally {
    database.close();
  }
};
const quoted = (text: string): string => `'${text.replaceAll("'", "''")}'`;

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
const show = async (
  made: ModerationWorld,
  session: PasskeySession,
  id: string,
  named = id,
): Promise<Got> =>
  got(
    await changeOn(local(made), session, `/admin/riders/${id}/email`, 'rider_email', {
      athleteId: named,
    }),
  );

/** The part under the heading `name`, up to the next part of its level. */
const under = (body: string, name: string, level = 2): string => {
  const after = body.split(new RegExp(`<h${String(level)}[^>]*>${name}</h${String(level)}>`))[1];
  if (after === undefined) throw new Error(`no part is called ${name}`);
  return after.split(/<h[23][ >]/)[0] ?? '';
};
/** A part as somebody reads it. */
const said = (html: string): string =>
  html
    .replace(/<(dt|th)[^>]*>/g, ' [')
    .replace(/<\/(dt|th)>/g, '] ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const emailed = (made: ModerationWorld, id: string, address: string): void =>
  inFile(
    made,
    `insert into recovery_email (athlete_id, address, confirmed_at) values ('${id}', ${quoted(address)}, 1)`,
  );

describe('one rider’s page (#5119, ADR 0130 D-7)', () => {
  it('says of a new account what it has and what it has not, in each of its parts', async () => {
    const made = await world();
    const { athleteId: id } = await made.rider('Ada');
    const { status, body, headers } = await open(made, await signedIn(made), id);
    expect(status).toBe(200);
    expect(body).toMatch(/<title>One rider — [^<]*<\/title>/);
    expect(body).toContain('<h1>One rider</h1>');
    const facts = said(under(body, '<bdi>Ada</bdi>'));
    for (const fact of [
      `[Account id] ${id}`,
      '[Username] None',
      '[State] Active',
      '[Made on] 2026-',
      '[How it joined] Not kept',
      '[Last signed in] Not kept here',
      '[Working devices] 1',
      '[Open reports] 0',
      '[18 or over] Not confirmed',
    ]) {
      expect(facts).toContain(fact);
    }
    expect(said(under(body, 'Email'))).toBe('None');
    expect(said(under(body, 'Devices'))).toMatch(
      /^1 in all\. .* Not kept here 2026-\S+ \S+ UTC Not kept here No, it works$/,
    );
    expect(said(under(body, 'Sign-ins'))).toBe('Not kept here');
    expect(said(under(body, 'Consents'))).toBe(
      '[Health data] None in force [AI write-ups] None in force [A model choosing bot tactics] None in force',
    );
    expect(said(under(body, 'Storage used'))).toMatch(/^[\d,]+ bytes( \(.*\))?$/);
    expect(said(under(body, 'Actions, from the moderation log', 3))).toBe(
      'No action has been taken.',
    );
    expect(said(under(body, 'Reports about this rider', 3))).toBe(
      'Nobody has reported this rider.',
    );
    expect(said(under(body, 'Appeals by this rider', 3))).toBe('This rider has not appealed.');
    // This opening is in it already.
    expect(said(under(body, 'What an admin has done, from the operator log'))).toContain(
      'One rider’s page opened',
    );
    expect(body).toContain('An account cannot be deleted here.');
    expect(body).toContain('action="/admin/sign-out"');
    expect(body.match(/<form /g)).toHaveLength(1);
    expect(headers.get('refresh')).toBe('900;url=/admin/status');
    expect(headers.get('cache-control')).toBe('no-store');
  });

  it('says of an account with a history what happened, when, by whom and in whose words', async () => {
    const made = await world();
    const { athleteId: id } = await made.rider('Ada');
    const { athleteId: other } = await made.rider('Ben');
    const deputy = made.deputy.athleteId;
    inFile(
      made,
      `update athlete set joined_by = 'approval', adult_confirmed_at = 1, health_data_consented_at = 1790000000, health_data_consent_version = '2026-12-08' where id = '${id}';
       insert into athlete_username (athlete_id, username, set_at) values ('${id}', 'ada', 1);
       insert into earlier_health_data_consent (athlete_id, version, consented_at, superseded_at) values ('${id}', null, 1780000000, 1790000000);
       insert into athlete_tactics_consent (athlete_id, model_address, recorded_at) values ('${id}', 'http://127.0.0.1:1/v1', 1790000060);
       insert into device_key (public_key, athlete_id, added_at, revoked_at) values ('ABCDEFGHIJKLM', '${id}', 1790000000, 1790003600);
       insert into report (id, athlete_id, target_athlete_id, reason, created_at, closed_at, closed_by_athlete_id, outcome) values
         (41, '${other}', '${id}', 'He shouted', 1790000000, 1790003600, '${deputy}', 'suspend'),
         (43, 'gone', '${id}', 'He pushed', 1790000000, null, null, null);
       insert into report (id, athlete_id, target_athlete_id, reason, created_at, room_id, flag_ceiling_watts_per_kilogram, flag_duration_seconds) values
         (42, null, '${id}', '431 W at 61.7 kg', 1790000000, 'a-room', 6.98, 1234);
       insert into moderation_log (id, at, action, actor_athlete_id, target_athlete_id, reason, report_id, room_id) values
         (51, 1790003600, 'suspend', '${deputy}', '${id}', 'Two lines\nof reason', 41, null),
         (52, 1790003600, 'host_remove_from_room', '${other}', '${id}', 'Too loud', null, 'a-room'),
         (53, 1790003600, 'rotate_voice', '${other}', '${id}', 'After entry 52.', null, 'a-room'),
         (54, 1790003600, 'refused_suspend', '${deputy}', '${id}', 'Again', null, null);
       insert into appeal (id, statement_log_id, appellant_athlete_id, grounds, filed_at, decided_at, outcome, decision, moderator_conflict) values
         (61, 51, '${id}', 'It was not me', 1790003600, 1790007200, 'reversed', 'You are right', 1),
         (62, 52, '${id}', 'Nor this', 1790003600, null, null, null, null);`,
    );
    const { body } = await open(made, await signedIn(made), id);
    const facts = said(under(body, '<bdi>Ada</bdi>'));
    for (const fact of [
      '[Username] ada',
      '[How it joined] By approval',
      '[Working devices] 1',
      '[Open reports] 2',
      '[18 or over] Confirmed',
    ]) {
      expect(facts).toContain(fact);
    }
    expect(said(under(body, 'Devices'))).toContain(
      '[ ABCDEFGH ] Not kept here 2026-09-21 14:13 UTC Not kept here 2026-09-21 15:13 UTC',
    );
    expect(body).not.toContain('ABCDEFGHI');
    expect(said(under(body, 'Consents'))).toBe(
      '[Health data] Given 2026-09-21 14:13 UTC , version 2026-12-08 [AI write-ups] None in force [A model choosing bot tactics] Given 2026-09-21 14:14 UTC',
    );
    expect(said(under(body, 'Earlier health data consents', 3))).toBe(
      'Given 2026-05-28 20:26 UTC , version not kept, replaced 2026-09-21 14:13 UTC',
    );
    const reports = said(under(body, 'Reports about this rider', 3));
    expect(reports).toContain(
      `Report 43 [Made] 2026-09-21 14:13 UTC [By] An account that is no longer here gone [State] Open The reporter’s words He pushed`,
    );
    expect(reports).toContain(
      'Report 42 [Made] 2026-09-21 14:13 UTC [By] The room itself [Room] a-room [State] Open The room reported this itself: a riding figure looked implausible.',
    );
    expect(reports).toContain(
      `Report 41 [Made] 2026-09-21 14:13 UTC [By] Ben ${other} [State] Closed 2026-09-21 15:13 UTC [Closed by] Deputy ${deputy} [Decision] Suspended an account The reporter’s words He shouted`,
    );
    expect(body).not.toMatch(/127\.0\.0\.1|431 W|61\.7|6\.98|1234/);
    const actions = said(under(body, 'Actions, from the moderation log', 3));
    expect(actions).toContain(
      `Suspended an account [When] 2026-09-21 15:13 UTC [Moderation log entry] 51 [By] Deputy ${deputy} [Report] 41 The moderator’s words Two lines of reason`,
    );
    expect(body).toContain('<bdi>Two lines</bdi><br><bdi>of reason</bdi>');
    expect(actions).toContain('[Room] a-room The host’s words Too loud');
    expect(actions).toContain('[Room] a-room The server’s words After entry 52.');
    expect(actions).toContain('Refused, and changed nothing: suspended an account');
    const appeals = said(under(body, 'Appeals by this rider', 3));
    expect(appeals).toContain('Appeal 62 [Made] 2026-09-21 15:13 UTC');
    expect(appeals).toContain('[State] Open The rider’s words Nor this');
    expect(appeals).toContain(
      '[Against moderation log entry] 51 [State] Decided 2026-09-21 16:13 UTC [Decision] The first decision was reversed [Decided by] The moderator who took the first decision The rider’s words It was not me The moderator’s words You are right',
    );
  });

  it('draws hostile text as text, whoever typed it and wherever it stands', async () => {
    const made = await world();
    const { athleteId: id } = await made.rider('Ada');
    const { athleteId: other } = await made.rider('Ben');
    const hostile = (part: string): string =>
      `</bdi></blockquote><script>${part}()</script>" onfocus="${part}\u202E\u0000&amp;`;
    const bad = (part: string): string =>
      quoted(hostile(part)).replace('\u0000', `' || char(0) || '`);
    inFile(
      made,
      `update athlete set display_name = ${bad('name')}, health_data_consented_at = 5, health_data_consent_version = ${bad('version')} where id = '${id}';
       update athlete set display_name = ${bad('reporter')} where id = '${other}';
       insert into athlete_username (athlete_id, username, set_at) values ('${id}', ${bad('username')}, 1);
       insert into recovery_email (athlete_id, address, confirmed_at) values ('${id}', ${bad('address')}, 1);
       insert into device_key (public_key, athlete_id, added_at) values ('<script>', '${id}', 1);
       insert into report (id, athlete_id, target_athlete_id, reason, created_at, room_id, closed_at, outcome) values (1, '${other}', '${id}', ${bad('report')}, 1, ${bad('room')}, 5, ${bad('outcome')});
       insert into moderation_log (id, at, action, actor_athlete_id, target_athlete_id, reason, room_id) values (1, 1, ${bad('action')}, ${bad('actor')}, '${id}', ${bad('reason')}, ${bad('place')});
       insert into appeal (id, statement_log_id, appellant_athlete_id, grounds, filed_at, decided_at, outcome, decision) values (1, 1, '${id}', ${bad('grounds')}, 1, 1, ${bad('ruling')}, ${bad('decision')});`,
    );
    const { status, body } = await show(made, await signedIn(made), id);
    expect(status, body).toBe(200);
    for (const part of [
      'name',
      'version',
      'reporter',
      'username',
      'address',
      'report',
      'outcome',
      'action',
      'reason',
      'grounds',
      'ruling',
      'decision',
    ]) {
      expect(body, part).toContain(riderText(hostile(part)));
    }
    for (const part of ['room', 'actor', 'place']) {
      expect(body, part).toContain(`&lt;script&gt;${part}()`);
    }
    // The page's own script, and no other.
    expect(body.match(/<script/g)).toHaveLength(1);
    expect(body).not.toContain('" onfocus');
    expect(body.match(/<title>[^<]*<\/title>/)?.[0]).toContain('One rider');
  });

  it('answers every id that has no account with one page, and an entry that names none', async () => {
    const made = await world();
    const { athleteId: id } = await made.rider('Ada');
    const session = await signedIn(made);
    const missing = await open(made, session, 'f'.repeat(32));
    expect(missing.status).toBe(404);
    expect(missing.body).toContain('<h1>There is no such account</h1>');
    for (const path of [`${id}x`, id.slice(1), `${id}%00`, 'a%2Fb', "x'or'1", id.toUpperCase()]) {
      const answer = await open(made, session, path);
      expect([answer.status, answer.body], path).toEqual([404, missing.body]);
    }
    const shown = await show(made, session, 'f'.repeat(32));
    expect([shown.status, shown.body]).toEqual([404, missing.body]);
    expect(new Set(entries(made).map((entry) => JSON.stringify(entry)))).toEqual(
      new Set(['["rider_opened","refused",null]', '["rider_email_shown","refused",null]']),
    );
  });

  it('goes on in one list by its row’s number, and refuses any other address', async () => {
    const made = await world();
    const { athleteId: id } = await made.rider('Ada');
    const rows = Array.from(
      { length: 60 },
      (_, index) =>
        `(${String(100 + index)}, 1, 'dismiss_report', 'x', '${id}', 'reason ${String(100 + index)}.')`,
    );
    inFile(
      made,
      `insert into moderation_log (id, at, action, actor_athlete_id, target_athlete_id, reason) values ${rows.join(', ')}`,
    );
    const session = await signedIn(made);
    const first = await open(made, session, id);
    const part = under(first.body, 'Actions, from the moderation log', 3);
    expect(said(part)).toContain('60 in all, 50 on this page.');
    expect(part).toContain('reason 110.');
    expect(part).not.toContain('reason 109.');
    expect(part).not.toContain('Newest');
    const older = /href="\/admin\/riders\/([^"]*)#actions">Older</.exec(part)?.[1] ?? '';
    expect(older).toBe(`${id}?list=actions&amp;before=110`);
    const next = under(
      (await open(made, session, older.replace('&amp;', '&'))).body,
      'Actions, from the moderation log',
      3,
    );
    expect(next).toContain('reason 109.');
    expect(next).not.toContain('reason 110.');
    expect(next).not.toContain('Older');
    expect(next).toContain(`<a href="/admin/riders/${id}#actions">Newest</a>`);
    const logged = entries(made).length;
    for (const query of [
      'list=actions',
      'before=5',
      'list=x&before=5',
      'list=actions&before=0',
      'list=actions&before=5e1',
      'list=actions&before=5&before=6',
      'list=actions&list=log&before=6',
      'list=actions&before=5&x=1',
      'x=1',
      'list=actions&before=99999999999999999999',
    ]) {
      const answer = await open(made, session, `${id}?${query}`);
      expect(answer.status, query).toBe(400);
      expect(answer.body, query).not.toContain('Ada');
    }
    expect(entries(made)).toHaveLength(logged);
  });

  it('is linked from the list, by the name of each rider', async () => {
    const made = await world();
    const { athleteId: id } = await made.rider('Ada');
    const session = await signedIn(made);
    const list = await got(
      await local(made).send('GET', '/admin/riders', { cookie: session.token }),
    );
    expect(list.body).toContain(`<a href="/admin/riders/${id}"><bdi>Ada</bdi></a>`);
  });

  it('that cannot be logged is not shown', async () => {
    const made = await world();
    const { athleteId: id } = await made.rider('Ada');
    emailed(made, id, 'ada@example.org');
    const session = await signedIn(made);
    inFile(
      made,
      `create trigger no_entry before insert on operator_log when new.action = 'rider_opened' begin select raise(abort, 'refused'); end`,
    );
    for (const answer of [await open(made, session, id), await show(made, session, id)]) {
      expect(answer.status).toBe(500);
      expect(answer.body).not.toMatch(/Ada|ada@/);
    }
    expect(entries(made)).toEqual([]);
  });
});

describe('Show (#5119, ADR 0130 D-7)', () => {
  it('draws the address in its own answer and in no other, with an entry, and goes back after 2 minutes', async () => {
    const made = await world();
    const { athleteId: id } = await made.rider('Ada');
    emailed(made, id, 'ada@example.org');
    const session = await signedIn(made);
    const hidden = await open(made, session, id);
    expect(said(under(hidden.body, 'Email'))).toBe(
      'Hidden: 1 confirmed. Show asks for your passkey, and each address shown is logged. Show',
    );
    const shown = await show(made, session, id);
    expect(shown.status).toBe(200);
    expect(said(under(shown.body, 'Email'))).toContain('ada@example.org (confirmed)');
    expect(shown.body.split('ada@example.org')).toHaveLength(2);
    expect(shown.headers.get('refresh')).toBe('120;url=/admin/status');
    expect(shown.headers.get('cache-control')).toBe('no-store');
    expect(under(shown.body, 'Email')).not.toContain('<form');
    for (const path of [
      `/admin/riders/${id}`,
      '/admin/riders',
      '/admin/log',
      '/admin/problems',
      '/admin/status',
    ]) {
      const page = await got(await local(made).send('GET', path, { cookie: session.token }));
      expect(page.status, path).toBe(200);
      expect(page.body, path).not.toContain('ada@example.org');
    }
    expect(made.instance.lines.join('\n')).not.toContain('ada@example.org');
    expect(entries(made)).toEqual([
      ['rider_opened', 'done', id],
      ['rider_email_shown', 'done', id],
      ['rider_opened', 'done', id],
      ['rider_opened', 'done', id],
      ['riders_listed', 'done', null],
    ]);
  });

  it('shows nothing to the same answer sent again, to one made for another rider, or to none', async () => {
    const made = await world();
    const { athleteId: id } = await made.rider('Ada');
    const { athleteId: other } = await made.rider('Ben');
    emailed(made, id, 'ada@example.org');
    emailed(made, other, 'ben@example.org');
    const session = await signedIn(made);
    const post = async (to: string, form: Record<string, string>): Promise<Got> =>
      got(
        await local(made).send('POST', `/admin/riders/${to}/email`, {
          cookie: session.token,
          form,
        }),
      );
    const make = (athleteId: string) =>
      steppedUpForm(local(made), session, 'rider_email', { athleteId });
    const form = await make(id);
    expect((await post(id, form)).body).toContain('ada@example.org');
    const again = await post(id, form);
    // For Ben, sent to Ada's address; the same with the id changed under the check; and with no check.
    const crossed = await post(id, await make(other));
    const changed = await post(id, { ...(await make(other)), athleteId: id });
    const bare = await post(id, { csrf: form.csrf ?? '', athleteId: id });
    expect([again, crossed, changed, bare].map(({ status }) => status)).toEqual([
      403, 400, 403, 403,
    ]);
    for (const { body } of [again, crossed, changed, bare]) {
      expect(body).not.toMatch(/@example\.org|Ada|Ben/);
    }
    expect(entries(made).filter((entry) => (entry as string[])[0] === 'rider_email_shown')).toEqual(
      [['rider_email_shown', 'done', id]],
    );
  });

  it('past 20 in an hour answers 429, from a second session too, with no address and no rider', async () => {
    const made = await world();
    const { athleteId: id } = await made.rider('Ada');
    emailed(made, id, 'ada@example.org');
    const now = Math.floor(made.clock.ms / 1000);
    for (let index = 1; index < EMAILS_AN_HOUR; index += 1) {
      inFile(
        made,
        `insert into operator_log (at, source, action, outcome, account_id) values (${String(now)}, 'admin_loopback', 'rider_email_shown', 'done', 'other')`,
      );
    }
    expect((await show(made, await signedIn(made), id)).status).toBe(200);
    const refused = await show(made, await signedIn(made), id);
    expect(refused.status).toBe(429);
    expect(refused.headers.get('retry-after')).toBe('3600');
    expect(refused.body).toContain('No more than 20 email addresses are shown in an hour.');
    expect(refused.body).not.toMatch(/ada@|Ada/);
  });
});

describe('the passkey check one rider’s page asks for (ADR 0130 D-6)', () => {
  /** Answers the check that is asked now, and says where it leads. */
  const checked = async (
    made: ModerationWorld,
    session: PasskeySession,
  ): Promise<string | null> => {
    const browser = local(made);
    const page = await got(await browser.send('GET', '/admin/status', { cookie: session.token }));
    const csrf = /name="csrf" value="([0-9a-f]{64})"/.exec(page.body)?.[1] ?? '';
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
    expect(done.status).toBe(303);
    return done.headers.get('location');
  };
  const lapse = (made: ModerationWorld): void =>
    inFile(made, 'update admin_session set passkey_answered_at = passkey_answered_at - 900');

  it('leads back to that rider, from the page and from *Show*, and is forgotten once used', async () => {
    const made = await world();
    const { athleteId: id } = await made.rider('Ada');
    emailed(made, id, 'ada@example.org');
    const session = await signedIn(made);
    lapse(made);
    const asks = await open(made, session, `${id}?list=log&before=5`);
    expect(asks.status).toBe(403);
    expect(asks.body).toContain('data-passkey="read"');
    expect(asks.body).not.toMatch(new RegExp(`Ada|${id}`));
    expect(await checked(made, session)).toBe(`/admin/riders/${id}`);
    const database = openDatabase(made.path);
    try {
      expect(database.prepare('select read_page, read_account from admin_session').all()).toEqual([
        { read_page: null, read_account: null },
      ]);
    } finally {
      database.close();
    }
    expect(await checked(made, session)).toBe('/admin/status');
    lapse(made);
    const form = await show(made, session, id);
    expect(form.status).toBe(403);
    expect(form.body).not.toMatch(/Ada|ada@/);
    expect(await checked(made, session)).toBe(`/admin/riders/${id}`);
    // The page about nobody that asks next does not keep the id.
    lapse(made);
    await open(made, session, id);
    await local(made).send('GET', '/admin/log', { cookie: session.token });
    expect(await checked(made, session)).toBe('/admin/log');
  });

  it('leads to the list for what is no id, asked for or in the file', async () => {
    const made = await world();
    const session = await signedIn(made);
    for (const path of ['a%2Fb', '%2e%2e%2fstatus', 'a.b', 'x'.repeat(129)]) {
      lapse(made);
      expect((await open(made, session, path)).status, path).toBe(403);
      expect(await checked(made, session), path).toBe('/admin/riders');
    }
    inFile(
      made,
      `update admin_session set read_page = '/admin/riders/{id}', read_account = '../status?x'`,
    );
    expect(await checked(made, session)).toBe('/admin/riders');
  });

  it('leads back to that rider where the answer was used up only after the page was let in', async () => {
    const made = await world();
    const { athleteId: id } = await made.rider('Ada');
    const session = await signedIn(made);
    made.clock.ms += 1_000;
    inFile(
      made,
      `create trigger used_up after update of last_seen_at on admin_session
       begin update admin_session set passkey_answered_at = null; end`,
    );
    const { status, body } = await open(made, session, id);
    expect(status).toBe(403);
    expect(body).toContain('data-passkey="read"');
    expect(body).not.toMatch(new RegExp(`Ada|${id}`));
    inFile(made, 'drop trigger used_up');
    expect(await checked(made, session)).toBe(`/admin/riders/${id}`);
  });

  it('asks where the 200th rider shown was this page, and shows nobody', async () => {
    const made = await world();
    const { athleteId: id } = await made.rider('Ada');
    const session = await signedIn(made);
    inFile(made, 'update admin_session set riders_shown = 199');
    // Sent together, as the page is asked for before its session is.
    const answers = await Promise.all(Array.from({ length: 5 }, () => open(made, session, id)));
    expect(answers.map(({ status }) => status).sort()).toEqual([200, 403, 403, 403, 403]);
    for (const { status, body } of answers) {
      if (status === 403) expect(body).toContain('data-passkey="read"');
    }
    expect(await checked(made, session)).toBe(`/admin/riders/${id}`);
  });
});

it('a moderation action has its words, and one this build does not know its own name', () => {
  expect(moderationText('unsuspend')).toBe('Lifted a suspension');
  expect(moderationText('refused_hide_item')).toBe('Refused, and changed nothing: hid an item');
  expect(moderationText('constructor')).toBe('constructor');
});
