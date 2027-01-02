// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * One rider's page and *Show* (#5119, ADR 0130 D-6, D-7, ADR 0132): what the
 * page holds, that an email address is in one answer and no other, and where a
 * passkey check leads back to. Who is let near it is `every-route.test.ts`'s,
 * and that it holds one rider alone `store/rider-admin.test.ts`'s.
 */

import { afterEach, describe, expect, it } from 'vitest';

import {
  startModerationWorld,
  TEST_STATEMENT,
  type ModerationWorld,
} from '../moderation/moderation-testing.ts';
import { MAXIMUM_REASON_LENGTH } from '../moderation/moderation.ts';
import { MAXIMUM_APPEAL_GROUNDS_LENGTH } from '../moderation/statements.ts';
import { EMAILS_AN_HOUR, ROWS_SHOWN } from '../store/one-rider.ts';
import { TEXT_SHOWN } from '../store/rider-admin.ts';
import { ADMIN_IDLE_SECONDS, ADMIN_LIFETIME_SECONDS } from './admin.ts';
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
import { moderationText, TEXT_CUT_TEXT } from './rider-page.ts';
import { riderText } from './rider-pages.ts';

const PORT = 8788;
const MANY = { limit: 100_000, windowMs: 60_000 };

let worlds: ModerationWorld[] = [];
afterEach(async () => {
  await Promise.all(worlds.map((each) => each.close()));
  worlds = [];
});

async function world(
  options: Parameters<typeof startModerationWorld>[0] = {},
): Promise<ModerationWorld> {
  const made = await startModerationWorld({
    unsynced: true,
    ...options,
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

/** Answers the check that is asked now, and says where it leads. */
const checked = async (made: ModerationWorld, session: PasskeySession): Promise<string | null> => {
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
    expect(said(under(body, 'Each device', 3))).toMatch(
      /1 in all\. .* Not kept here 2026-\S+ \S+ UTC Not kept here No, it works This is the account’s last working device, so it cannot be revoked here: [^<]* use Suspend\.$/,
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
    // To sign out, and to end the rider's sessions: neither *Show* nor *Revoke* has anything to do.
    expect(body.match(/<form /g)).toHaveLength(2);
    expect(headers.get('cache-control')).toBe('no-store');
  });

  it('says what the server wrote as riders and moderators used it, in each of its parts', async () => {
    const made = await world();
    const ada = await made.rider('Ada');
    const ben = await made.rider('Ben');
    const { deputy } = made;
    const done = async (
      as: typeof ada,
      path: string,
      body: Record<string, unknown>,
    ): Promise<Record<string, unknown>> => {
      const answer = await made.as(as, 'POST', path, body);
      expect(answer.status, `${path} ${JSON.stringify(answer.body)}`).toBeLessThan(300);
      return answer.body as Record<string, unknown>;
    };
    const report = async (reason: string): Promise<string> => {
      await done(ben, '/v1/reports', { athleteId: ada.athleteId, reason });
      const open = await made.as(deputy, 'GET', '/v1/moderation/reports');
      const { reports } = open.body as { reports: { reportId: number; reason: string }[] };
      return String(reports.find((each) => each.reason === reason)?.reportId);
    };
    const first = await report('She rang her bell');
    await done(deputy, `/v1/moderation/reports/${first}/dismiss`, { reason: 'A bell is no abuse' });
    const second = await report('She shouted at me');
    const { logId } = await done(
      deputy,
      `/v1/moderation/athletes/${ada.athleteId}/hide-display-name`,
      { reason: 'Named after an insult', reportId: Number(second), statement: TEST_STATEMENT },
    );
    await done(ada, `/v1/statements/${String(logId)}/appeal`, { grounds: 'It is my name' });
    const queue = await made.as(deputy, 'GET', '/v1/moderation/appeals');
    const [filed] = (queue.body as { appeals: { appealId: number }[] }).appeals;
    await done(deputy, `/v1/moderation/appeals/${String(filed?.appealId)}/decide`, {
      outcome: 'reversed',
      decision: 'So it is',
    });
    const session = await signedIn(made);
    const { body } = await open(made, session, ada.athleteId);
    const actions = said(under(body, 'Actions, from the moderation log', 3));
    expect(actions).toMatch(/^3 in all\./);
    expect(actions).toContain(
      `[By] Deputy ${deputy.athleteId} [Report] ${first} The moderator’s words A bell is no abuse`,
    );
    expect(actions).toContain('Hid a display name');
    expect(actions).toContain('The moderator’s words So it is');
    expect(actions).toContain(`[Report] ${second} The moderator’s words Named after an insult`);
    expect(said(under(body, 'What an admin has done, from the operator log'))).toMatch(
      /One rider’s page opened .* done 3 riders shown/,
    );
    const reports = said(under(body, 'Reports about this rider', 3));
    expect(reports).toMatch(/^2 in all\./);
    expect(reports).toContain(`[By] Ben ${ben.athleteId} [State] Closed`);
    expect(reports).toContain(
      '[Decision] Dismissed a report The reporter’s words She rang her bell',
    );
    const appeals = said(under(body, 'Appeals by this rider', 3));
    expect(appeals).toContain(`[Against moderation log entry] ${String(logId)} [State] Decided`);
    expect(appeals).toContain(
      '[Decision] The first decision was reversed [Decided by] The moderator who took the first decision The rider’s words It is my name The moderator’s words So it is',
    );
    // Ben reported others, and nobody reported Ben: none of it is on his page.
    const his = (await open(made, session, ben.athleteId)).body;
    expect(said(under(his, 'Actions, from the moderation log', 3))).toBe(
      'No action has been taken.',
    );
    expect(his).not.toMatch(/her bell|shouted/);
  });

  it('never shows a decision about one rider on the page of another whose report was given its number', async () => {
    const made = await world();
    const ada = await made.rider('Ada');
    const ben = await made.rider('Ben');
    const cat = await made.rider('Cat');
    const dan = await made.rider('Dan');
    const { deputy } = made;
    const report = async (by: typeof ada, about: typeof ada): Promise<string> => {
      made.clock.ms += 60_000;
      await made.as(by, 'POST', '/v1/reports', { athleteId: about.athleteId, reason: 'Look' });
      const open = await made.as(deputy, 'GET', '/v1/moderation/reports');
      return String((open.body as { reports: { reportId: number }[] }).reports.at(-1)?.reportId);
    };
    const suspended = await report(ben, ada);
    expect(
      (
        await made.as(deputy, 'POST', `/v1/moderation/athletes/${ada.athleteId}/suspend`, {
          reason: 'Suspended Ada',
          reportId: Number(suspended),
          statement: TEST_STATEMENT,
        })
      ).status,
    ).toBe(200);
    const dismissed = await report(ben, ada);
    const dismiss = async (id: string, reason: string): Promise<void> => {
      const { status } = await made.as(deputy, 'POST', `/v1/moderation/reports/${id}/dismiss`, {
        reason,
      });
      expect(status).toBe(200);
    };
    await dismiss(dismissed, 'About Ada alone');
    const session = await signedIn(made);
    const actionsOf = async (rider: typeof ada): Promise<string> =>
      said(
        under(
          (await open(made, session, rider.athleteId)).body,
          'Actions, from the moderation log',
          3,
        ),
      );
    expect(await actionsOf(ada)).toMatch(
      new RegExp(`^2 in all.*\\[Report\\] ${dismissed} .*\\[Report\\] ${suspended} `),
    );
    await made.freshRead((store) => store.eraseAthlete(ben.athleteId));
    // The dismissal says nobody, and what it was about is gone with who reported it.
    expect(await actionsOf(ada)).toMatch(/^1 in all\. Suspended an account/);
    const numbers = [await report(cat, dan), await report(cat, dan)];
    expect(numbers).toEqual([suspended, dismissed]);
    expect(await actionsOf(dan)).toBe('No action has been taken.');
    expect(await actionsOf(ada)).not.toContain('[Report]');
    await dismiss(dismissed, 'About Dan alone');
    expect(await actionsOf(dan)).toMatch(/^1 in all\..* About Dan alone$/);
    expect(await actionsOf(ada)).toMatch(/^1 in all\..* Suspended Ada$/);
  });

  it('nor where all of that happens in one second, by one moderator', async () => {
    const made = await world();
    const [ada, ben, cat, dan] = [
      await made.rider('Ada'),
      await made.rider('Ben'),
      await made.rider('Cat'),
      await made.rider('Dan'),
    ];
    const dismissed = async (
      by: typeof ada,
      about: typeof ada,
      reason: string,
    ): Promise<string> => {
      await made.as(by, 'POST', '/v1/reports', { athleteId: about.athleteId, reason: 'Look' });
      const open = await made.as(made.deputy, 'GET', '/v1/moderation/reports');
      const id = String(
        (open.body as { reports: { reportId: number }[] }).reports.at(-1)?.reportId,
      );
      const path = `/v1/moderation/reports/${id}/dismiss`;
      expect((await made.as(made.deputy, 'POST', path, { reason })).status).toBe(200);
      return id;
    };
    const began = made.clock.ms;
    const first = await dismissed(ben, ada, 'About Ada alone');
    await made.freshRead((store) => store.eraseAthlete(ben.athleteId));
    expect(await dismissed(cat, dan, 'About Dan alone')).toBe(first);
    expect(made.clock.ms).toBe(began);
    const session = await signedIn(made);
    const { body } = await open(made, session, dan.athleteId);
    expect(body).not.toContain('About Ada alone');
    expect(said(under(body, 'Actions, from the moderation log', 3))).toMatch(
      /^1 in all\..* About Dan alone$/,
    );
    expect((await open(made, session, ada.athleteId)).body).toContain('No action has been taken.');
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
       insert into device_key (public_key, athlete_id, added_at, revoked_at, last_used_at) values ('${'0a1b2c3d4e5f6071'.repeat(4)}', '${id}', 1790000000, 1790003600, 1790000060), ('${'fedcba9876543210'.repeat(4)}', '${id}', 1790000000, null, 1791000000);
       insert into report (id, athlete_id, target_athlete_id, reason, created_at, closed_at, closed_by_athlete_id, outcome) values
         (41, '${other}', '${id}', 'He shouted', 1790000000, 1790003600, '${deputy}', 'suspend'),
         (43, '${other}', '${id}', 'He pushed', 1790000000, null, null, null),
         (44, '${other}', '${id}', 'He rang', 1790000000, 1790003600, 'gone', 'dismiss_report');
       insert into report (id, athlete_id, target_athlete_id, reason, created_at, room_id, flag_ceiling_watts_per_kilogram, flag_duration_seconds) values
         (42, null, '${id}', '431 W at 61.7 kg', 1790000000, 'a-room', 6.98, 1234);
       insert into moderation_log (id, at, action, actor_athlete_id, target_athlete_id, reason, report_id, room_id) values
         (51, 1790003600, 'suspend', '${deputy}', '${id}', 'Two lines\nof reason', 41, null),
         (52, 1790003600, 'host_remove_from_room', '${other}', '${id}', 'Too loud', null, 'a-room'),
         (53, 1790003600, 'rotate_voice', '${other}', '${id}', 'After entry 52.', null, 'a-room'),
         (54, 1790003600, 'refused_suspend', '${deputy}', '${id}', 'Again', null, null),
         (55, 1790003600, 'dismiss_report', 'gone', null, 'A bell', 44, null);
       insert into appeal (id, statement_log_id, appellant_athlete_id, grounds, filed_at, decided_at, outcome, decision, moderator_conflict) values
         (61, 51, '${id}', 'It was not me', 1790003600, 1790007200, 'reversed', 'You are right', 1),
         (62, 52, '${id}', 'Nor this', 1790003600, null, null, null, null);`,
    );
    const { body } = await open(made, await signedIn(made), id);
    const facts = said(under(body, '<bdi>Ada</bdi>'));
    for (const fact of [
      '[Username] ada',
      '[How it joined] By approval',
      '[Working devices] 2',
      '[Open reports] 2',
      '[18 or over] Confirmed',
    ]) {
      expect(facts).toContain(fact);
    }
    expect(said(under(body, 'Each device', 3))).toContain(
      '[ 0a1b2c3d ] Not kept here 2026-09-21 14:13 UTC Not kept here 2026-09-21 15:13 UTC',
    );
    expect(said(under(body, 'Each device', 3))).toContain(
      '[ fedcba98 ] Not kept here 2026-09-21 14:13 UTC Not kept here No, it works',
    );
    // When a key was last used is not said, of a key or of the rider (ADR 0130 D-3).
    expect(body).toMatch(/2026-09-21/);
    expect(body).not.toMatch(/2026-10-03|2026-09-21 14:14 UTC<[^.]*<\/td>/);
    expect(body).not.toContain('0a1b2c3d4');
    expect(said(under(body, 'Consents'))).toBe(
      '[Health data] Given 2026-09-21 14:13 UTC , version 2026-12-08 [AI write-ups] None in force [A model choosing bot tactics] None in force. One was given 2026-09-21 14:14 UTC , for a model that is not in use now.',
    );
    expect(said(under(body, 'Earlier health data consents', 3))).toBe(
      '1 in all. Given 2026-05-28 20:26 UTC , version not kept, replaced 2026-09-21 14:13 UTC',
    );
    const reports = said(under(body, 'Reports about this rider', 3));
    expect(reports).toContain(
      `Report 43 [Made] 2026-09-21 14:13 UTC [By] Ben ${other} [State] Open The reporter’s words He pushed`,
    );
    expect(reports).toContain(
      'Report 42 [Made] 2026-09-21 14:13 UTC [By] The room itself [Room] a-room [State] Open The room reported this itself: a riding figure looked implausible.',
    );
    expect(reports).toContain(
      `Report 41 [Made] 2026-09-21 14:13 UTC [By] Ben ${other} [State] Closed 2026-09-21 15:13 UTC [Closed by] Deputy ${deputy} [Decision] Suspended an account The reporter’s words He shouted`,
    );
    expect(body).not.toMatch(/127\.0\.0\.1|431 W|61\.7|6\.98|\b1234\b/);
    const actions = said(under(body, 'Actions, from the moderation log', 3));
    expect(actions).toContain(
      `Suspended an account [When] 2026-09-21 15:13 UTC [Moderation log entry] 51 [By] Deputy ${deputy} [Report] 41 The moderator’s words Two lines of reason`,
    );
    expect(body).toContain('<bdi>Two lines</bdi><br><bdi>of reason</bdi>');
    expect(actions).toContain('[Room] a-room The host’s words Too loud');
    expect(actions).toContain('[Room] a-room The server’s words After entry 52.');
    expect(actions).toContain('Refused, and changed nothing: suspended an account');
    // Whoever closed a report or acted may have left since; a reporter's reports go with them.
    for (const part of [reports, actions]) {
      expect(part).toContain('An account that is no longer here gone');
    }
    const appeals = said(under(body, 'Appeals by this rider', 3));
    expect(appeals).toContain('Appeal 62 [Made] 2026-09-21 15:13 UTC');
    expect(appeals).toContain('[State] Open The rider’s words Nor this');
    expect(appeals).toContain(
      '[Against moderation log entry] 51 [State] Decided 2026-09-21 16:13 UTC [Decision] The first decision was reversed [Decided by] The moderator who took the first decision The rider’s words It was not me The moderator’s words You are right',
    );
  });

  it('shows the start of each long text and says so, and keeps its own weight', async () => {
    expect(TEXT_SHOWN).toBeGreaterThanOrEqual(
      Math.max(MAXIMUM_REASON_LENGTH, MAXIMUM_APPEAL_GROUNDS_LENGTH),
    );
    const made = await world();
    const { athleteId: id } = await made.rider('Ada');
    const { athleteId: other } = await made.rider('Ben');
    const long = `'${'\u007f'.repeat(TEXT_SHOWN * 5)}'`;
    const each = `with recursive n(i) as (select 1 union all select i + 1 from n where i < ${String(ROWS_SHOWN)})`;
    inFile(
      made,
      `insert into report (id, athlete_id, target_athlete_id, reason, created_at) ${each} select i, '${other}', '${id}', ${long}, 1 from n;
       insert into moderation_log (id, at, action, actor_athlete_id, target_athlete_id, reason) ${each} select i, 1, 'suspend', '${other}', '${id}', ${long} from n;
       insert into appeal (id, statement_log_id, appellant_athlete_id, grounds, filed_at, decided_at, outcome, decision) ${each} select i, i, '${id}', ${long}, 1, 1, 'upheld', ${long} from n;`,
    );
    const { status, body } = await show(made, await signedIn(made), id);
    expect(status).toBe(200);
    const texts = ROWS_SHOWN * 4;
    expect(body.split(TEXT_CUT_TEXT)).toHaveLength(texts + 1);
    expect(body.split('<code>U+007F</code>')).toHaveLength(texts * TEXT_SHOWN + 1);
    expect(Buffer.byteLength(body)).toBeLessThan(8_600_000);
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

  it('shows the newest 10 of what an admin has done, how many there are, and the way to the rest', async () => {
    const made = await world();
    const { athleteId: id } = await made.rider('Ada');
    const session = await signedIn(made);
    for (let index = 0; index < 12; index += 1) await open(made, session, id);
    const heading = 'What an admin has done, from the operator log';
    const { body } = await open(made, session, id);
    const part = under(body, heading);
    expect(said(part)).toContain('13 in all, 10 on this page.');
    const rest = /href="([^"]*)#log">Older</.exec(part)?.[1]?.replace('&amp;', '&') ?? '';
    const next = under(
      (await open(made, session, rest.replace('/admin/riders/', ''))).body,
      heading,
    );
    expect(said(next)).toContain('14 in all, 3 on this page.');
  });

  it('goes on in one list by its row’s number, and refuses any other address', async () => {
    const made = await world();
    const { athleteId: id } = await made.rider('Ada');
    const rows = Array.from(
      { length: 60 },
      (_, index) =>
        `(${String(100 + index)}, 1, 'unsuspend', 'x', '${id}', 'reason ${String(100 + index)}.')`,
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

describe('when one rider’s page closes by itself (ADR 0132 D-7)', () => {
  const send = async (made: ModerationWorld, session: PasskeySession, path: string): Promise<Got> =>
    got(await local(made).send('GET', path, { cookie: session.token }));
  /** What a browser with no script does when a page has been open as long as its header says. */
  const follow = async (
    made: ModerationWorld,
    session: PasskeySession,
    page: Got,
  ): Promise<{ readonly after: number; readonly to: string; readonly page: Got }> => {
    const [, after = '', to = ''] =
      /^([0-9]+);url=(.*)$/.exec(page.headers.get('refresh') ?? '') ?? [];
    made.clock.ms += Number(after) * 1000;
    return { after: Number(after), to, page: await send(made, session, to) };
  };
  const linkIn = (body: string, name: string): string =>
    (new RegExp(`<a[^>]*href="([^"]*)">${name}</a>`).exec(body)?.[1] ?? '').replaceAll(
      '&amp;',
      '&',
    );

  it('goes, while the sign-in still holds, to a page that names nobody, says why and leads back', async () => {
    const made = await world();
    const { athleteId: id } = await made.rider('Ada');
    const session = await signedIn(made);
    const page = await open(made, session, id);
    expect(page.body).toContain('This page closes by itself after 12 minutes.');
    const logged = entries(made).length;
    const closed = await follow(made, session, page);
    expect([closed.after, closed.to, closed.page.status]).toEqual([
      720,
      `/admin/riders/${id}/closed`,
      200,
    ]);
    expect(closed.page.body).toContain('<h1>One rider’s page was closed</h1>');
    expect(closed.page.body).toContain('A page about a rider closes by itself after a while');
    expect(closed.page.body).not.toContain('Ada');
    expect(closed.page.headers.get('refresh')).toBeNull();
    expect(entries(made)).toHaveLength(logged);
    const again = linkIn(closed.page.body, 'Open that rider’s page again');
    expect(again).toBe(`/admin/riders/${id}`);
    // The passkey answered 12 minutes ago, and has to again, for this and for every such page.
    for (const path of [again, '/admin/riders', '/admin/accounts', '/admin/rooms', '/admin/log']) {
      const asked = await send(made, session, path);
      expect([asked.status, asked.body.includes('data-passkey="read"')], path).toEqual([403, true]);
      expect(asked.body, path).not.toMatch(/Ada|Owner/);
    }
    expect(entries(made)).toHaveLength(logged);
    await send(made, session, again);
    expect(await checked(made, session)).toBe(again);
    expect((await send(made, session, again)).body).toContain('<bdi>Ada</bdi>');
  });

  it('asks for no passkey and ends nothing when somebody else’s page or a typed address leads there', async () => {
    const made = await world();
    const { athleteId: id } = await made.rider('Ada');
    const session = await signedIn(made);
    for (const site of ['cross-site', 'same-site', 'none', null]) {
      const answer = await local(made).send('GET', `/admin/riders/${id}/closed`, {
        cookie: session.token,
        site,
      });
      expect(answer.status, String(site)).toBe(403);
    }
    expect((await open(made, session, id)).status).toBe(200);
    // Nor does another session's page closing ask this one.
    const second = await signedIn(made);
    await send(made, second, `/admin/riders/${id}/closed`);
    expect((await open(made, session, id)).status).toBe(200);
    expect((await open(made, second, id)).status).toBe(403);
  });

  it('that page does not keep the sign-in: it ends when it would have, unless somebody presses', async () => {
    const made = await world();
    const { athleteId: id } = await made.rider('Ada');
    const session = await signedIn(made);
    await follow(made, session, await open(made, session, id));
    made.clock.ms += (ADMIN_IDLE_SECONDS - 720 - 1) * 1000;
    expect((await send(made, session, `/admin/riders/${id}/closed`)).status).toBe(200);
    made.clock.ms += 1000;
    const over = await send(made, session, `/admin/riders/${id}/closed`);
    expect([over.status, over.headers.get('location')]).toEqual([303, '/admin/sign-in']);
  });

  it('leads to Riders for what is no id', async () => {
    const made = await world();
    const session = await signedIn(made);
    const { status, body } = await send(made, session, '/admin/riders/a%2Fb/closed');
    expect(status).toBe(200);
    expect(body).not.toContain('Open that rider');
    expect(body).toContain('<a href="/admin/riders">Go to Riders</a>');
  });

  it('offers one press to stay, on the same rows of the same list', async () => {
    const made = await world();
    const { athleteId: id } = await made.rider('Ada');
    const session = await signedIn(made);
    for (const path of [id, `${id}?list=log&before=5`]) {
      const { body } = await open(made, session, path);
      expect(body).toContain('data-closes="720" data-warns="600"');
      expect(linkIn(body, 'Stay on this page')).toBe(`/admin/riders/${path}`);
    }
    made.clock.ms += 719_000;
    // The passkey has not answered for longer than that.
    expect((await open(made, session, id)).status).toBe(200);
  });

  it('closes before the sign-in ends, 2 hours after it began, says so, and offers no press that would not help', async () => {
    const made = await world();
    const { athleteId: id } = await made.rider('Ada');
    const session = await signedIn(made);
    const closing = async (left: number): Promise<Got> => {
      inFile(
        made,
        `update admin_session set last_seen_at = ${String(Math.floor(made.clock.ms / 1000))}, passkey_answered_at = ${String(Math.floor(made.clock.ms / 1000))}, expires_at = ${String(Math.floor(made.clock.ms / 1000) + left)}`,
      );
      return open(made, session, id);
    };
    expect((await closing(ADMIN_LIFETIME_SECONDS)).body).toContain('Stay on this page');
    expect((await closing(781)).headers.get('refresh')).toMatch(/^720;/);
    const page = await closing(400);
    expect(page.body).toContain(
      'This page closes by itself after 5 minutes, because your sign-in ends.',
    );
    expect(page.body).toContain('data-closes="340" data-warns="220"');
    expect(page.body).toContain('To go on, sign out and sign in again.');
    expect(page.body).not.toContain('Stay on this page');
    expect((await follow(made, session, page)).page.status).toBe(200);
    const last = await closing(61);
    expect(last.body).toContain('This page closes by itself in less than a minute');
    expect(last.body).toContain('data-closes="31" data-warns="0"');
    expect((await follow(made, session, last)).page.status).toBe(200);
  });

  it('with an address on it closes after 2 minutes where no script hides the address first', async () => {
    const made = await world();
    const { athleteId: id } = await made.rider('Ada');
    emailed(made, id, 'ada@example.org');
    const session = await signedIn(made);
    const shown = await show(made, session, id);
    expect(shown.body).toContain('<div data-hides="120"><ul class="shown">');
    expect(shown.body).toContain('data-closes="720"');
    expect(linkIn(shown.body, 'Stay on this page')).toBe(`/admin/riders/${id}`);
    const closed = await follow(made, session, shown);
    expect([closed.after, closed.page.status]).toEqual([120, 200]);
    expect(closed.page.body).not.toMatch(/ada@|Ada/);
  });
});

describe('a consent that names a service or a model (#5119, ADR 0132 D-5)', () => {
  const LOCAL = 'http://127.0.0.1:11434/v1';

  it('is asked about only once the locks have let the page through', async () => {
    let asked = 0;
    const made = await world({
      tactics: {
        local: () => {
          asked += 1;
          return Promise.resolve({ offered: true, model: { baseUrl: new URL(LOCAL), model: 'm' } });
        },
      },
    });
    const { athleteId: id } = await made.rider('Ada');
    emailed(made, id, 'ada@example.org');
    const session = await signedIn(made);
    const during = async (what: () => Promise<Got>): Promise<readonly [number, boolean]> => {
      const before = asked;
      const { status } = await what();
      return [status, asked > before];
    };
    expect(await during(() => open(made, session, id))).toEqual([200, true]);
    expect(await during(() => show(made, session, id))).toEqual([200, true]);
    expect(await during(() => open(made, session, 'nobody'))).toEqual([404, false]);
    expect(await during(() => show(made, session, 'nobody'))).toEqual([404, false]);
    inFile(made, 'update admin_session set passkey_answered_at = null');
    expect(await during(() => open(made, session, id))).toEqual([403, false]);
  });

  it('is in force for the one in use now alone, and names it in neither case', async () => {
    const made = await world({
      tactics: {
        local: () =>
          Promise.resolve({ offered: true, model: { baseUrl: new URL(LOCAL), model: 'm' } }),
      },
    });
    const { athleteId: id } = await made.rider('Ada');
    const session = await signedIn(made);
    const consents = async (): Promise<string> => {
      const { body } = await open(made, session, id);
      expect(body).not.toMatch(/:11434|service\.example/);
      return said(under(body, 'Consents')).replace(/^.*?\[AI/, '[AI');
    };
    inFile(
      made,
      `insert into athlete_hosted_key (athlete_id, url, model, iv, ciphertext, set_at) values ('${id}', 'https://service.example/v1', 'm', x'00', x'00', 1);
       insert into athlete_hosted_consent (athlete_id, origin, recorded_at) values ('${id}', 'https://service.example', 1790000000);
       insert into athlete_tactics_consent (athlete_id, model_address, recorded_at) values ('${id}', '${new URL(LOCAL).href}', 1790000060);`,
    );
    expect(await consents()).toBe(
      '[AI write-ups] Given 2026-09-21 14:13 UTC [A model choosing bot tactics] Given 2026-09-21 14:14 UTC',
    );
    inFile(
      made,
      `update athlete_hosted_key set url = 'https://another.service.example/v1';
       update athlete_tactics_consent set model_address = 'http://127.0.0.1:11434/v2';`,
    );
    expect(await consents()).toBe(
      '[AI write-ups] None in force. One was given 2026-09-21 14:13 UTC , for a key or service that is not in use now. [A model choosing bot tactics] None in force. One was given 2026-09-21 14:14 UTC , for a model that is not in use now.',
    );
  });
});

describe('Show (#5119, ADR 0130 D-7)', () => {
  it('draws the address in its own answer and in no other, with an entry for each', async () => {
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

  it('says *None* of an account that has none any more, and nothing of what was shown', async () => {
    const made = await world();
    const { athleteId: id } = await made.rider('Ada');
    const shown = await show(made, await signedIn(made), id);
    expect([shown.status, said(under(shown.body, 'Email'))]).toEqual([200, 'None']);
    expect(shown.body).not.toContain('>Hide<');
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
      expect(body).toContain(
        `<a href="/admin/riders/${id}" class="action">Go back to that rider’s page</a>`,
      );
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
    expect(refused.body).toContain(
      `<a href="/admin/riders/${id}" class="action">Go back to that rider’s page</a>`,
    );
    expect(refused.body).toContain('No more than 20 email addresses are shown in an hour.');
    expect(refused.body).not.toMatch(/ada@|Ada/);
  });
});

it('says of an account with more than 20 addresses that they cannot be shown, and offers no form for it', async () => {
  const made = await world();
  const { athleteId: id } = await made.rider('Ada');
  const session = await signedIn(made);
  const waiting = (count: number): void =>
    inFile(
      made,
      `delete from recovery_email_confirmation; insert into recovery_email_confirmation (token_sha256, athlete_id, address, expires_at) values ${Array.from({ length: count }, (_, index) => `('${String(index)}', '${id}', 'ada${String(index)}@example.org', 9999999999)`).join(', ')}`,
    );
  waiting(EMAILS_AN_HOUR);
  expect(under((await open(made, session, id)).body, 'Email')).toContain('<form');
  waiting(EMAILS_AN_HOUR + 1);
  const part = under((await open(made, session, id)).body, 'Email');
  expect(said(part)).toBe(
    'Hidden: 21 not confirmed. This account has more than 20 email addresses. No more than 20 are shown in an hour, so they cannot be shown here.',
  );
  expect(part).not.toContain('<form');
  const { status, body, headers } = await show(made, session, id);
  expect([status, headers.get('retry-after')]).toEqual([409, null]);
  expect(body).toContain('so they cannot be shown here.');
  expect(body).toContain(
    `<a href="/admin/riders/${id}" class="action">Go back to that rider’s page</a>`,
  );
  expect(body).not.toMatch(/Ada|@example/);
});

describe('the passkey check one rider’s page asks for (ADR 0130 D-6)', () => {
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
