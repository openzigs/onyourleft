// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The Audit log page (#5123, ADR 0130 D-6, D-7): what it draws of each log,
 * what its filters and its search find, the one entry a session leaves, and
 * what is never on it. Who is let near it is `every-route.test.ts`'s, and who
 * its data route answers `riders-page.test.ts`'s.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';

import { DEFAULT_BODY_LIMIT_BYTES } from '../config.ts';
import {
  startModerationWorld,
  TEST_STATEMENT,
  type ModerationWorld,
  type Rider,
} from '../moderation/moderation-testing.ts';
import { SETUP_INVITE_REASON } from '../setup/setup-routes.ts';
import { AUDIT_ROWS_SHOWN } from '../store/audit.ts';
import { openDatabase } from '../store/node-sqlite.ts';
import { TEXT_SHOWN } from '../store/rider-admin.ts';
import { OPERATOR_ACTIONS } from '../store/sql-store.ts';
import {
  adminBrowser,
  csrfOnPage,
  passkeySessionOn,
  type AdminBrowser,
  type AdminRequestOptions,
  type CeremonyOptions,
  type PasskeySession,
} from './admin-testing.ts';
import type { AdminLimits } from './admin.ts';
import {
  AUDIT_ACTOR_HINT,
  AUDIT_DATES_HINT,
  AUDIT_NOT_SHOWN_TEXT,
  AUDIT_SEARCH_HINT,
  AUDIT_UNREADABLE_TEXT,
} from './audit-page.ts';
import { auditAsked, auditQueryOf } from './audit-query.ts';
import { LOG_ENTRY_NOT_SHOWN_TEXT } from './pages.ts';
import { MODERATION_ACTIONS, TEXT_CUT_TEXT } from './rider-page.ts';

const PORT = 8788;
const MANY = { limit: 100_000, windowMs: 60_000 };

let worlds: ModerationWorld[] = [];
afterEach(async () => {
  await Promise.all(worlds.map((each) => each.close()));
  worlds = [];
});

async function world(limits: Partial<AdminLimits> = {}): Promise<ModerationWorld> {
  const made = await startModerationWorld({
    unsynced: true,
    admin: {
      loopbackPort: PORT,
      riderPages: true,
      limits: {
        perAddress: MANY,
        overall: MANY,
        readsPerSession: MANY,
        searchesPerSession: MANY,
        ...limits,
      },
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

type Value = string | number | null;
function inFile<T = Record<string, unknown>>(
  made: ModerationWorld,
  sql: string,
  ...values: Value[]
): T[] {
  const database = openDatabase(made.path);
  try {
    return database.prepare(sql).all(...values) as T[];
  } finally {
    database.close();
  }
}
const run = (made: ModerationWorld, sql: string): void => {
  const database = openDatabase(made.path);
  try {
    database.exec(sql);
  } finally {
    database.close();
  }
};

const operatorEntry = (made: ModerationWorld, entry: Readonly<Record<string, Value>>): number => {
  const row = { at: 1_790_000_000, source: 'cli', action: 'backup', outcome: 'done', ...entry };
  const names = Object.keys(row);
  return Number(
    inFile<{ id: number }>(
      made,
      `insert into operator_log (${names.join(', ')}) values (${names.map(() => '?').join(', ')}) returning id`,
      ...Object.values<Value>(row),
    )[0]?.id,
  );
};
const moderationEntry = (made: ModerationWorld, entry: Readonly<Record<string, Value>>): number => {
  const row = {
    at: 1_790_000_000,
    actor_athlete_id: made.owner.athleteId,
    action: 'suspend',
    reason: 'a reason',
    ...entry,
  };
  const names = Object.keys(row);
  return Number(
    inFile<{ id: number }>(
      made,
      `insert into moderation_log (${names.join(', ')}) values (${names.map(() => '?').join(', ')}) returning id`,
      ...Object.values<Value>(row),
    )[0]?.id,
  );
};

interface Got {
  readonly status: number;
  readonly body: string;
  readonly location: string | null;
}
const got = async (answer: Response): Promise<Got> => ({
  status: answer.status,
  body: await answer.text(),
  location: answer.headers.get('location'),
});
const open = async (
  made: ModerationWorld,
  session: PasskeySession,
  query = '',
  options: AdminRequestOptions = {},
): Promise<Got> =>
  got(await local(made).send('GET', `/admin/audit${query}`, { cookie: session.token, ...options }));
const ask = async (
  made: ModerationWorld,
  session: PasskeySession,
  form: Readonly<Record<string, string>>,
): Promise<Got> => {
  const csrf = await csrfOnPage(local(made), session.token, '/admin/status');
  return got(
    await local(made).send('POST', '/admin/audit/search', {
      cookie: session.token,
      form: { csrf, ...form },
    }),
  );
};

/** What a cell says to somebody who reads it. */
const said = (html: string): string =>
  html
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
/** Each row: its heading and its six cells, as text. */
const rowsOf = (body: string): string[][] =>
  [...body.matchAll(/<tr role="row"><th scope="row"[^>]*>([\s\S]*?)<\/tr>/g)].map(([, row = '']) =>
    row
      .split(/<\/t[hd]>/)
      .slice(0, -1)
      .map(said),
  );
/** Each entry of a page as `operator 12`, in its order. */
const entriesOn = (body: string): string[] =>
  rowsOf(body).map((row) => (row[2] ?? '').toLowerCase().replace(' log entry', ''));
/** The same from the file itself, by the conditions a reader would put in words. */
const inBoth = (made: ModerationWorld, where: string): string[] =>
  inFile<{ log: string; id: number }>(
    made,
    `select * from (
       select 'operator' as log, id, at, actor_athlete_id as actor, action, outcome from operator_log
       union all
       select 'moderation', id, at, actor_athlete_id, action,
         iif(substr(action, 1, 8) = 'refused_', 'refused', 'done') from moderation_log
     ) where ${where} order by at desc, log desc, id desc`,
  ).map(({ log, id }) => `${log} ${String(id)}`);
const openedEntries = (made: ModerationWorld) =>
  inFile(
    made,
    `select source, actor_athlete_id as actor, detail, outcome, account_id as account
     from operator_log where action = 'audit_opened' order by id`,
  );

describe('the Audit log page (#5123, ADR 0130 D-7)', () => {
  it('shows both logs as one, newest first, and says of each entry which log it is in, when, who, what came of it and what it is about', async () => {
    const made = await world();
    const ada = await made.rider('Ada');
    const session = await signedIn(made);
    const at = Math.floor(made.clock.ms / 1000) + 100;
    const passkey = '0123456789abcdef';
    const ids = [
      operatorEntry(made, {
        at: at + 4,
        source: 'admin_loopback',
        actor_athlete_id: made.owner.athleteId,
        action: 'rider_sessions_ended',
        detail: 'rider_asked,ended=2',
        account_id: ada.athleteId,
      }),
      moderationEntry(made, {
        at: at + 3,
        actor_athlete_id: made.deputy.athleteId,
        action: 'refused_suspend',
        target_athlete_id: ada.athleteId,
        report_id: 3,
        room_id: 'room-1',
        reason: 'Shouted\nat others',
      }),
      operatorEntry(made, {
        at: at + 2,
        source: 'admin_loopback',
        actor_athlete_id: made.owner.athleteId,
        action: 'admin_sign_in',
        detail: 'passkey',
        passkey_id: passkey,
      }),
      operatorEntry(made, { at: at + 1, action: 'backup', outcome: 'failed' }),
      moderationEntry(made, { at, action: 'rotate_voice', reason: 'The server said this.' }),
    ];
    const { status, body } = await open(made, session);
    expect(status).toBe(200);
    const moment = (plus: number): string =>
      `${new Date((at + plus) * 1000).toISOString().slice(0, 19).replace('T', ' ')} UTC`;
    const deputy = inFile<{ display_name: string }>(
      made,
      'select display_name from athlete where id = ?',
      made.deputy.athleteId,
    )[0]?.display_name;
    expect(rowsOf(body).slice(0, 5)).toEqual([
      [
        'Rider signed out everywhere',
        moment(4),
        `Operator log Entry ${String(ids[0])}`,
        'You, the owner from the admin pages, on the server machine',
        'Done',
        `Ada ${ada.athleteId}`,
        'the rider asked, 2 sessions ended',
      ],
      [
        'Refused, and changed nothing: suspended an account',
        moment(3),
        `Moderation log Entry ${String(ids[1])}`,
        `${String(deputy)} ${made.deputy.athleteId}`,
        'Refused',
        `Ada ${ada.athleteId} Report 3 Room room-1`,
        'The moderator’s words Shouted at others',
      ],
      [
        'Signed in to the admin pages',
        moment(2),
        `Operator log Entry ${String(ids[2])}`,
        'You, the owner from the admin pages, on the server machine',
        'Done',
        `Passkey ${passkey}`,
        'with a passkey',
      ],
      [
        'Backup taken',
        moment(1),
        `Operator log Entry ${String(ids[3])}`,
        'No account from the command line on the host',
        'Failed',
        'None',
        'None',
      ],
      [
        'Replaced a room’s Discord voice channel',
        moment(0),
        `Moderation log Entry ${String(ids[4])}`,
        'You, the owner',
        'Done',
        'None',
        'The server’s words The server said this.',
      ],
    ]);
    expect(body).toContain(`<a href="/admin/riders/${ada.athleteId}"><bdi>Ada</bdi></a>`);
    expect(entriesOn(body)).toEqual(inBoth(made, 'true'));
    expect(body).toMatch(/<title>Audit log — [^<]*<\/title>/);
    expect(body).toContain('aria-current="page">Audit log</a>');
  });

  it('names each cell by its own column, for a screen reader and for the blocks of a narrow screen', async () => {
    const made = await world();
    const { body } = await open(made, await signedIn(made));
    const heads = [...body.matchAll(/role="columnheader">([^<]*)</g)].map(([, head]) => head);
    expect(heads).toEqual(['Action', 'When', 'Log', 'Who', 'Outcome', 'About', 'Detail']);
    const [first = ''] = /<tr role="row"><th scope="row"[\s\S]*?<\/tr>/.exec(body) ?? [];
    expect([...first.matchAll(/data-label="([^"]*)"/g)].map(([, label]) => label)).toEqual(
      heads.slice(1),
    );
  });

  it('shows 50 at a time to the end, each entry once, where a page ends inside one second of both logs', async () => {
    const made = await world();
    const session = await signedIn(made);
    for (let index = 0; index < 60; index += 1) {
      operatorEntry(made, { at: 1_790_000_000 + Math.floor(index / 40) });
      moderationEntry(made, { at: 1_790_000_000 + Math.floor(index / 40) });
    }
    // One an old clock wrote: newest by its number and oldest by its time.
    operatorEntry(made, { at: 5 });
    const every: string[] = [];
    let query = '';
    const sizes: number[] = [];
    for (;;) {
      const { status, body } = await open(made, session, query);
      expect(status).toBe(200);
      every.push(...entriesOn(body));
      sizes.push(entriesOn(body).length);
      expect(body).toContain(`${String(inBoth(made, 'true').length)} entries. `);
      expect(body.includes('>Newest entries</a>')).toBe(query !== '');
      const next = /href="\/admin\/audit(\?[^"]*)">Older entries/.exec(body)?.[1];
      if (next === undefined) break;
      // An address holds an entry's place, and nothing of the entry.
      expect(next).toMatch(/^\?before=[0-9]+-(operator|moderation)-[0-9]+$/);
      query = next;
    }
    expect(every).toEqual(inBoth(made, 'true'));
    expect(sizes.slice(0, 2)).toEqual([AUDIT_ROWS_SHOWN, AUDIT_ROWS_SHOWN]);
    expect(sizes).toHaveLength(3);
  });

  it('offers no page after a last one of exactly 50, and says so of one that is empty', async () => {
    const made = await world();
    const session = await signedIn(made);
    for (let index = 0; index < 50; index += 1) moderationEntry(made, { action: 'hide_item' });
    const { body } = await open(made, session, '?action=hide_item');
    expect(body).toContain('50 entries match. 50 on this page.');
    expect(body).not.toContain('Older entries');
    const past = await open(made, session, '?action=hide_item&before=5-operator-1');
    expect(past.body).toContain('There are no older entries.');
    const none = await open(made, session, '?action=restore');
    expect(none.body).toContain('No entry matches.');
  });

  it('filters by date, log, who, action and outcome, one by one and together', async () => {
    const made = await world();
    const session = await signedIn(made);
    const owner = made.owner.athleteId;
    const day = Date.parse('2026-10-03T00:00:00Z') / 1000;
    for (const at of [day - 1, day, day + 86_399, day + 86_400]) {
      operatorEntry(made, { at });
      operatorEntry(made, { at, source: 'app', actor_athlete_id: owner, outcome: 'refused' });
      operatorEntry(made, { at, source: 'app', actor_athlete_id: 'former', outcome: 'failed' });
      moderationEntry(made, { at });
      moderationEntry(made, { at, actor_athlete_id: 'x', action: 'refused_suspend' });
      moderationEntry(made, { at, action: 'unsuspend' });
    }
    await open(made, session);
    const SQL: Readonly<Record<string, string>> = {
      'from=2026-10-03': `at >= ${String(day)}`,
      'to=2026-10-03': `at < ${String(day + 86_400)}`,
      'from=2026-10-03&to=2026-10-03': `at between ${String(day)} and ${String(day + 86_399)}`,
      'log=operator': `log = 'operator'`,
      'log=moderation': `log = 'moderation'`,
      'who=owner': `actor = '${owner}'`,
      'who=others': `actor <> '${owner}'`,
      'who=nobody': 'actor is null',
      'action=backup': `action = 'backup'`,
      // One that was refused is of the same action; its outcome tells it apart.
      'action=suspend': `action in ('suspend', 'refused_suspend')`,
      'action=suspend&outcome=refused': `action = 'refused_suspend'`,
      'action=suspend&outcome=done': `action = 'suspend'`,
      'log=operator&action=suspend': 'false',
      'outcome=done': `outcome = 'done'`,
      'outcome=refused': `outcome = 'refused'`,
      'outcome=failed': `outcome = 'failed'`,
      'from=2026-10-03&log=operator&who=owner&action=backup&outcome=refused': `at >= ${String(day)} and log = 'operator' and actor = '${owner}' and action = 'backup' and outcome = 'refused'`,
    };
    for (const [query, where] of Object.entries(SQL)) {
      const { status, body } = await open(made, session, `?${query}`);
      expect(status, query).toBe(200);
      const wanted = inBoth(made, where);
      expect(entriesOn(body), query).toEqual(wanted);
      // Each filter finds something and leaves something out, or it is held to nothing.
      expect(wanted.length, query).toBeLessThan(inBoth(made, 'true').length);
      if (where !== 'false') expect(wanted.length, query).toBeGreaterThan(0);
      // And each is drawn back into the form.
      for (const [name, value] of new URLSearchParams(query)) {
        expect(body, query).toMatch(
          name === 'from' || name === 'to'
            ? new RegExp(`name="${name}" value="${value}"`)
            : new RegExp(`<option value="${value}" selected>`),
        );
      }
      expect(body, query).toContain('<a href="/admin/audit">Show every entry</a>');
    }
  });

  it('keeps the filters on the older page and on the way back to the newest', async () => {
    const made = await world();
    const session = await signedIn(made);
    for (let index = 0; index < 60; index += 1) moderationEntry(made, { action: 'hide_item' });
    const first = await open(made, session, '?log=moderation&action=hide_item');
    const next = /href="\/admin\/audit(\?[^"]*)">Older/.exec(first.body)?.[1] ?? '';
    expect(next).toMatch(/^\?log=moderation&amp;action=hide_item&amp;before=/);
    const second = await open(made, session, next.replaceAll('&amp;', '&'));
    expect(entriesOn(second.body)).toHaveLength(10);
    expect(second.body).toContain(
      '<a href="/admin/audit?log=moderation&amp;action=hide_item">Newest entries</a>',
    );
  });

  it('refuses an address or a form that is none of its own, and writes nothing', async () => {
    const made = await world();
    const session = await signedIn(made);
    const bad = [
      '?from=2026-02-30',
      '?from=yesterday',
      '?to=2026-1-1',
      '?log=both',
      '?who=Ada',
      '?action=no_such_action',
      '?action=refused_suspend',
      '?outcome=Done',
      '?before=1-other-1',
      '?before=1-operator-0',
      "?before=1-operator-1'",
      '?other=planted',
      '?log=operator&log=moderation',
      // ⚠️ What is searched for is never in an address.
      '?words=suspended',
    ];
    for (const query of bad) {
      const { status, body } = await open(made, session, query);
      expect([status, body.includes('There is no such list')], query).toEqual([400, true]);
      expect(body, query).not.toContain(query.split('=')[1] ?? '');
    }
    const long = 'x'.repeat(101);
    const forms: Record<string, string>[] = [
      { words: long },
      { words: 'a\u0007b' },
      { words: 'a', log: 'both' },
    ];
    for (const form of forms) {
      expect((await ask(made, session, form)).status).toBe(400);
    }
    expect(openedEntries(made)).toEqual([]);
    // The control, and a filter left empty is none.
    expect((await open(made, session, '?from=&to=&log=operator')).status).toBe(200);
  });

  it('has one form, which asks for entries: none changes or deletes one', async () => {
    const made = await world();
    const session = await signedIn(made);
    for (let index = 0; index < 60; index += 1) operatorEntry(made, {});
    for (const { body } of [
      await open(made, session),
      await ask(made, session, { words: 'backup' }),
    ]) {
      const forms = [...body.matchAll(/<form [^>]*action="([^"]*)"/g)].map(([, to]) => to);
      expect(new Set(forms)).toEqual(new Set(['/admin/sign-out', '/admin/audit/search']));
      expect(body).not.toContain('data-step-up');
      expect(body).not.toContain('<script');
    }
  });

  it('marks the three reasons the server writes itself as its own, and a moderator’s invitation as theirs', async () => {
    const made = await world();
    const session = await signedIn(made);
    const at = Math.floor(made.clock.ms / 1000) + 100;
    const WHOSE = [
      ['mint_invite', SETUP_INVITE_REASON, 'The server’s words'],
      ['mint_invite', 'For the club ride', 'The moderator’s words'],
      // The same sentence by somebody who is not the owner is their own.
      ['mint_invite', SETUP_INVITE_REASON, 'The moderator’s words', made.deputy.athleteId],
      ['suspend', SETUP_INVITE_REASON, 'The moderator’s words'],
      ['activate_moderator_key', 'a sentence', 'The server’s words'],
      ['rotate_voice', 'a sentence', 'The server’s words'],
      ['refused_host_remove_from_room', 'a sentence', 'The host’s words'],
    ] as const;
    WHOSE.forEach(([action, reason, , by = made.owner.athleteId], index) => {
      moderationEntry(made, { at: at - index, action, reason, actor_athlete_id: by });
    });
    const { body } = await open(made, session);
    expect(
      rowsOf(body)
        .slice(0, WHOSE.length)
        .map((row) => row[6]),
    ).toEqual(WHOSE.map(([, reason, by]) => `${by} ${reason}`));
  });

  it('shows the start of a long reason and says so, and weighs no more for what was stored', async () => {
    const made = await world();
    const session = await signedIn(made);
    const at = Math.floor(made.clock.ms / 1000) + 100;
    // As long as a request could carry before a reason had a limit everywhere, in
    // characters that are drawn as their numbers.
    const stored = '\u007f'.repeat(DEFAULT_BODY_LIMIT_BYTES - 100);
    for (let each = 0; each < AUDIT_ROWS_SHOWN; each += 1) {
      moderationEntry(made, { at, action: 'mint_invite', reason: stored });
    }
    const { status, body } = await open(made, session);
    expect(status).toBe(200);
    expect(rowsOf(body)).toHaveLength(AUDIT_ROWS_SHOWN);
    expect(body.split(TEXT_CUT_TEXT)).toHaveLength(AUDIT_ROWS_SHOWN + 1);
    expect(body.split('<code>U+007F</code>')).toHaveLength(AUDIT_ROWS_SHOWN * TEXT_SHOWN + 1);
    expect(Buffer.byteLength(body)).toBeLessThan(2_200_000);
  });

  it('cuts a reason after its last character that fits and no sooner, and finds only what it shows', async () => {
    const made = await world();
    const session = await signedIn(made);
    const at = Math.floor(made.clock.ms / 1000) + 100;
    // Two bytes and two units each, so that a limit in either would cut it sooner.
    const whole = '\u{1f6b2}'.repeat(TEXT_SHOWN);
    const ids = [
      moderationEntry(made, { at: at + 2, reason: whole }),
      moderationEntry(made, { at: at + 1, reason: `${whole}beyond` }),
      // SQLite's own functions read a text to its first NUL.
      moderationEntry(made, { at, reason: 'before\u0000after' }),
    ];
    const details = rowsOf((await open(made, session)).body)
      .slice(0, 3)
      .map((row) => row[6]);
    expect(details).toEqual([
      `The moderator’s words ${whole}`,
      `The moderator’s words ${whole} ${TEXT_CUT_TEXT}`,
      'The moderator’s words before U+0000 after',
    ]);
    expect(entriesOn((await ask(made, session, { words: 'beyond' })).body)).toEqual([]);
    expect(entriesOn((await ask(made, session, { words: '\u{1f6b2}' })).body)).toEqual([
      `moderation ${String(ids[0])}`,
      `moderation ${String(ids[1])}`,
    ]);
  });

  it('does not say that nothing was changed once its entry is written', async () => {
    const made = await world();
    const session = await signedIn(made);
    // No such moment can be drawn.
    moderationEntry(made, { at: 1e15, reason: 'a marked reason' });
    const before = made.instance.lines.length;
    const { status, body } = await open(made, session);
    expect(status).toBe(503);
    expect(openedEntries(made)).toHaveLength(1);
    expect(body).toContain(`<p class="problem">${AUDIT_NOT_SHOWN_TEXT}</p>`);
    expect(body).not.toContain('Nothing was changed');
    expect(body).not.toContain('a marked reason');
    expect(made.instance.lines.slice(before).join('\n')).toContain('"event":"unhandled"');
  });

  it('does not say it either where the answer itself cannot be made', async () => {
    const made = await world();
    const session = await signedIn(made);
    const real = JSON.stringify;
    const spy = vi.spyOn(JSON, 'stringify').mockImplementation((...given: unknown[]) => {
      const [value] = given;
      if (typeof value === 'object' && value !== null && 'entries' in value) {
        throw new RangeError('Invalid string length');
      }
      return real(...(given as Parameters<typeof real>));
    });
    const { status, body } = await open(made, session).finally(() => {
      spy.mockRestore();
    });
    expect(status).toBe(503);
    expect(openedEntries(made)).toHaveLength(1);
    expect(body).toContain(AUDIT_NOT_SHOWN_TEXT);
    expect(body).not.toContain('Nothing was changed');
  });

  it('says a field’s hint at the field itself: UTC at the two dates, and what No account is at Who', async () => {
    const made = await world();
    const { body } = await open(made, await signedIn(made));
    const hintOf = (id: string): string => {
      const field = new RegExp(`<(?:input|select)[^>]* id="${id}"[^>]*>`).exec(body)?.[0] ?? '';
      const hint = /aria-describedby="([^"]*)"/.exec(field)?.[1] ?? 'none';
      return new RegExp(`id="${hint}">([^<]*)<`).exec(body)?.[1] ?? 'none';
    };
    expect(['audit-words', 'audit-from', 'audit-to', 'audit-who', 'audit-log'].map(hintOf)).toEqual(
      [AUDIT_SEARCH_HINT, AUDIT_DATES_HINT, AUDIT_DATES_HINT, AUDIT_ACTOR_HINT, 'none'],
    );
  });

  it('says so where the logs cannot be read, and shows nothing', async () => {
    const made = await world();
    const session = await signedIn(made);
    moderationEntry(made, { reason: 'a marked reason' });
    await open(made, session);
    run(made, 'alter table moderation_log rename to elsewhere');
    for (const read of [() => open(made, session), () => ask(made, session, { words: 'marked' })]) {
      const before = made.instance.lines.length;
      const { status, body } = await read();
      expect(made.instance.lines.slice(before).join('\n')).toContain('"event":"unhandled"');
      expect(status).toBe(503);
      expect(body).toContain(
        '<p class="problem">The logs could not be read. Nothing was changed. Try again.</p>',
      );
      expect(body).not.toContain('a marked reason');
      expect(rowsOf(body)).toEqual([]);
    }
  });
});

describe('a search of the Audit log (#5123)', () => {
  it('finds the words an entry shows, the code it is kept as, a reason, or a whole account id', async () => {
    const made = await world();
    const ada = await made.rider('Ada');
    const session = await signedIn(made);
    const owner = made.owner.athleteId;
    const from = { source: 'admin_loopback', actor_athlete_id: owner };
    const entry = {
      ended: operatorEntry(made, {
        ...from,
        action: 'rider_sessions_ended',
        detail: 'rider_asked,ended=2',
        account_id: ada.athleteId,
      }),
      revoked: operatorEntry(made, {
        ...from,
        action: 'rider_device_revoked',
        detail: 'device_lost,ended=0',
      }),
      kept: operatorEntry(made, { action: 'restore', detail: 'blobs=3,keys_rotated' }),
      // Not in the log's own words, so nothing of it is drawn, and nothing of it is found.
      strange: operatorEntry(made, { action: 'zebra_crossing' }),
    };
    const reason = {
      percent: moderationEntry(made, { action: 'hide_item', reason: '100% Spam_mail' }),
      about: moderationEntry(made, {
        action: 'unsuspend',
        reason: 'It is over',
        target_athlete_id: ada.athleteId,
      }),
      by: moderationEntry(made, {
        action: 'dismiss_report',
        reason: 'Nothing in it',
        actor_athlete_id: ada.athleteId,
      }),
    };
    const op = (id: number): string => `operator ${String(id)}`;
    const mod = (id: number): string => `moderation ${String(id)}`;
    const FINDS: readonly (readonly [string, readonly string[]])[] = [
      ['signed out everywhere', [op(entry.ended)]],
      ['the rider asked, 2 SESSIONS', [op(entry.ended)]],
      ['ended=2', [op(entry.ended)]],
      ['no session ended', [op(entry.revoked)]],
      ['rider_device_revoked', [op(entry.revoked)]],
      ['keys_rotated', [op(entry.kept)]],
      ['zebra', []],
      ['lifted a suspension', [mod(reason.about)]],
      ['IT IS over', [mod(reason.about)]],
      ['100%', [mod(reason.percent)]],
      ['spam_mail', [mod(reason.percent)]],
      // A pattern's own signs are letters.
      ['%', [mod(reason.percent)]],
      ['s_am', []],
      [ada.athleteId, [op(entry.ended), mod(reason.by), mod(reason.about)]],
      // Part of an id is no id, and a name is in no entry.
      [ada.athleteId.slice(0, -1), []],
      ['Ada', []],
    ];
    for (const [words, found] of FINDS) {
      const { status, body } = await ask(made, session, { words });
      expect(status, words).toBe(200);
      expect(entriesOn(body).sort(), words).toEqual([...found].sort());
    }
    // With a filter, both hold.
    const both = await ask(made, session, {
      words: ada.athleteId,
      log: 'moderation',
      who: 'owner',
    });
    expect(entriesOn(both.body)).toEqual([mod(reason.about)]);
  });

  it('finds a word whichever apostrophe it or the entry has', async () => {
    const made = await world();
    const session = await signedIn(made);
    const reasons = [
      moderationEntry(made, { reason: 'The rider’s own words' }),
      moderationEntry(made, { reason: "The rider's own words" }),
    ].map((id) => `moderation ${String(id)}`);
    const removed = [
      `moderation ${String(moderationEntry(made, { action: 'host_remove_from_room' }))}`,
    ];
    for (const [straightOne, curly, found] of [
      ["rider's own", 'rider’s own', reasons],
      ["room's host", 'room’s host', removed],
    ] as const) {
      for (const words of [straightOne, curly]) {
        const { body } = await ask(made, session, { words });
        expect(entriesOn(body).sort(), words).toEqual([...found].sort());
        // Drawn back as it was typed.
        expect(body).toContain(`value="${words.replaceAll("'", '&#39;')}"`);
      }
    }
  });

  it('goes on by a form, its words in no address, entry, log line or title, and with none leads to the filters’ own address', async () => {
    const made = await world();
    const session = await signedIn(made);
    const words = 'Zz-planted-words';
    for (let index = 0; index < 60; index += 1) {
      moderationEntry(made, { action: 'hide_item', reason: index === 30 ? 'other' : 'Spam' });
    }
    const first = await ask(made, session, { words: 'spam', log: 'moderation' });
    expect(first.body).toContain('59 entries match. 50 on this page.');
    const [form = ''] =
      /<form [^>]*aria-label="Older entries">[\s\S]*?<\/form>/.exec(first.body) ?? [];
    const fields = Object.fromEntries(
      [...form.matchAll(/name="([^"]*)" value="([^"]*)"/g)].map(([, name, value]) => [name, value]),
    ) as Record<string, string>;
    expect(fields).toMatchObject({ words: 'spam', log: 'moderation' });
    const second = await got(
      await local(made).send('POST', '/admin/audit/search', {
        cookie: session.token,
        form: fields,
      }),
    );
    expect([...entriesOn(first.body), ...entriesOn(second.body)]).toEqual(
      inBoth(
        made,
        `log = 'moderation' and id in (select id from moderation_log where reason = 'Spam')`,
      ),
    );

    const found = await ask(made, session, { words });
    expect(found.body.split(words)).toHaveLength(2);
    expect(found.body).not.toMatch(
      new RegExp(`<title>[^<]*${words}|(?:href|action)="[^"]*${words}`),
    );
    expect(JSON.stringify(inFile(made, 'select * from operator_log'))).not.toContain(words);
    expect(made.instance.lines.join('\n')).not.toContain(words);

    const none = await ask(made, session, {
      words: ' ',
      log: 'operator',
      from: '2026-10-03',
      to: '',
    });
    expect([none.status, none.location]).toEqual([
      303,
      '/admin/audit?from=2026-10-03&log=operator',
    ]);
  });

  it('past the searches of a minute answers 429 and reads nothing, where the page still opens', async () => {
    const made = await world({ searchesPerSession: { limit: 1, windowMs: 60_000 } });
    const session = await signedIn(made);
    expect((await ask(made, session, { words: 'backup' })).status).toBe(200);
    const past = await ask(made, session, { words: 'backup' });
    expect(past.status).toBe(429);
    expect(rowsOf(past.body)).toEqual([]);
    expect((await open(made, session)).status).toBe(200);
  });
});

describe('the entry of the Audit log page, and what it counts (#5123, ADR 0130 D-6, ADR 0132 D-2)', () => {
  it('is one for each session, however often it is read, with no word of what was asked', async () => {
    const made = await world();
    const first = await signedIn(made);
    await open(made, first, '?log=operator', { site: 'none' });
    await open(made, first);
    await ask(made, first, { words: 'backup' });
    await Promise.all(Array.from({ length: 5 }, () => open(made, first)));
    const entry = {
      source: 'admin_loopback',
      actor: made.owner.athleteId,
      outcome: 'done',
      account: null,
    };
    expect(openedEntries(made)).toEqual([{ ...entry, detail: 'outside' }]);
    const second = await signedIn(made);
    // Sent together, the first of them writes it.
    await Promise.all(Array.from({ length: 5 }, () => open(made, second)));
    expect(openedEntries(made)).toEqual([
      { ...entry, detail: 'outside' },
      { ...entry, detail: null },
    ]);
  });

  it('that cannot be written shows nothing, and is still owed after that', async () => {
    const made = await world();
    const session = await signedIn(made);
    moderationEntry(made, { reason: 'a marked reason' });
    run(
      made,
      `create trigger no_entry before insert on operator_log when new.action = 'audit_opened' begin select raise(abort, 'refused'); end`,
    );
    const failed = await open(made, session);
    expect(failed.status).toBe(503);
    expect(failed.body).toContain(AUDIT_UNREADABLE_TEXT);
    expect(failed.body).not.toContain('a marked reason');
    run(made, 'drop trigger no_entry');
    expect((await open(made, session)).body).toContain('a marked reason');
    expect(openedEntries(made)).toHaveLength(1);
  });

  const shownIn = (made: ModerationWorld): number =>
    Number(
      inFile<{ n: number }>(made, 'select max(riders_shown) as n from admin_session')[0]?.n ?? -1,
    );

  it('counts each account on the page once, and not the owner’s own', async () => {
    const made = await world();
    const session = await signedIn(made);
    const before = entriesOn((await open(made, session, '?who=owner')).body).length;
    expect(before).toBeGreaterThan(0);
    const start = shownIn(made);
    moderationEntry(made, { action: 'hide_item', target_athlete_id: 'aa', actor_athlete_id: 'bb' });
    moderationEntry(made, { action: 'hide_item', target_athlete_id: 'aa' });
    moderationEntry(made, { action: 'hide_item', target_athlete_id: 'cc' });
    await open(made, session, '?action=hide_item');
    expect(shownIn(made)).toBe(start + 3);
  });

  it('asks for the passkey once 200 riders have been shown, shows nobody, and leads back', async () => {
    const made = await world();
    const session = await signedIn(made);
    for (let index = 0; index < 250; index += 1) {
      moderationEntry(made, { action: 'hide_item', target_athlete_id: `many${String(index)}` });
    }
    let query = '?action=hide_item';
    for (let page = 0; page < 4; page += 1) {
      const { status, body } = await open(made, session, query);
      expect(status).toBe(200);
      query = (/href="\/admin\/audit(\?[^"]*)">Older/.exec(body)?.[1] ?? '').replaceAll(
        '&amp;',
        '&',
      );
    }
    const asked = await open(made, session, query);
    expect(asked.status).toBe(403);
    expect(asked.body).toContain('data-passkey="read"');
    expect(asked.body).not.toContain('many');

    const browser = local(made);
    const csrf = await csrfOnPage(browser, session.token, '/admin/status');
    const options = await browser.send('POST', '/admin/read-check/options', {
      cookie: session.token,
      form: { csrf },
    });
    const { rpId, challenge } = (await options.json()) as CeremonyOptions;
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
    expect([done.status, done.headers.get('location')]).toEqual([303, '/admin/audit']);
    expect((await open(made, session, query)).status).toBe(200);
  });
});

describe('what is drawn of an entry, and what never is (#5123, ADR 0130 D-7, D-8)', () => {
  it('draws hostile text as text, wherever it stands', async () => {
    const made = await world();
    const rider = await made.rider('Bob');
    const session = await signedIn(made);
    const hostile = `<script>alert(1)</script>"'&\u202e`;
    inFile(
      made,
      'update athlete set display_name = ? where id = ? returning id',
      hostile,
      rider.athleteId,
    );
    moderationEntry(made, {
      reason: hostile,
      target_athlete_id: rider.athleteId,
      // An id is the server's own, and is drawn as text as well.
      actor_athlete_id: '<script>alert(2)',
      action: hostile,
      room_id: '<script>alert(3)',
    });
    operatorEntry(made, { action: 'no_such_action' });
    const page = await open(made, session);
    const searched = await ask(made, session, { words: `<script>alert(1)</script>"'&` });
    for (const { status, body } of [page, searched]) {
      expect(status).toBe(200);
      expect(body).not.toContain('<script');
      expect(body).not.toContain('\u202e');
      expect(body).toContain('&lt;script&gt;');
      expect(body).toContain('U+202E');
    }
    expect(rowsOf(page.body).some((row) => row.at(-1) === LOG_ENTRY_NOT_SHOWN_TEXT)).toBe(true);
    expect(page.body).not.toContain('no_such_action');
  });

  it('never a reporter’s words, an appeal’s grounds or a room’s own figures, where the reason of the decision is there', async () => {
    const made = await world();
    const ada = await made.rider('Ada');
    const ben = await made.rider('Ben');
    const filed = await made.as(ben, 'POST', '/v1/reports', {
      athleteId: ada.athleteId,
      reason: 'the reporter typed this',
    });
    expect(filed.status).toBeLessThan(300);
    const mine = inFile<{ id: number }>(
      made,
      `insert into report (athlete_id, target_athlete_id, reason, created_at, room_id, flag_duration_seconds, flag_ceiling_watts_per_kilogram)
       values (null, ?, 'held 7.654321 W/kg for 9876543 s', 5, 'room', 9876543, 7.654321) returning id`,
      ada.athleteId,
    )[0]?.id;
    for (const id of inFile<{ id: number }>(made, 'select id from report').map((each) => each.id)) {
      const done = await made.as(
        made.owner,
        'POST',
        `/v1/moderation/reports/${String(id)}/dismiss`,
        { reason: `decided on ${String(id)}` },
      );
      expect(done.status).toBe(200);
    }
    const suspended = await made.as(
      made.owner,
      'POST',
      `/v1/moderation/athletes/${ada.athleteId}/suspend`,
      { reason: 'the moderator typed this', statement: TEST_STATEMENT },
    );
    expect(suspended.status).toBe(200);
    run(
      made,
      `insert into appeal (appellant_athlete_id, statement_log_id, grounds, filed_at)
       values ('${ada.athleteId}', (select max(id) from moderation_log), 'the rider appealed so', 6)`,
    );
    const session = await signedIn(made);
    const { body } = await open(made, session);
    expect(body).toContain(`decided on ${String(mine)}`);
    expect(body).toContain('the moderator typed this');
    // Figures too long to stand in a random id or token by chance.
    const figures = ['7.654321', '9876543'];
    for (const never of ['the reporter typed this', 'the rider appealed so', ...figures]) {
      expect(body).not.toContain(never);
      expect(rowsOf((await ask(made, session, { words: never })).body), never).toEqual([]);
    }
  });

  it('keeps the entries about a rider who was looked up and then erased, by their id alone', async () => {
    const made = await world();
    const ada: Rider = await made.rider('Ada');
    const session = await signedIn(made);
    const opened = await local(made).send('GET', `/admin/riders/${ada.athleteId}`, {
      cookie: session.token,
    });
    expect(opened.status).toBe(200);
    expect((await open(made, session, '?action=rider_opened')).body).toContain('Ada');
    await made.freshRead((store) => store.eraseAthlete(ada.athleteId));
    const { body } = await open(made, session, '?action=rider_opened');
    expect(rowsOf(body).map((row) => row[5])).toEqual([
      `An account that is no longer here ${ada.athleteId}`,
    ]);
    expect(body).not.toContain(`/admin/riders/${ada.athleteId}`);
    expect(body).not.toContain('Ada');
  });
});

describe('what the page can be asked (#5123)', () => {
  it('no action has one name in both logs, or a filter for it would leave one out', () => {
    expect(MODERATION_ACTIONS.filter((name) => OPERATOR_ACTIONS.includes(name as never))).toEqual(
      [],
    );
    expect(MODERATION_ACTIONS.length).toBeGreaterThan(10);
  });

  it('a field that is not there, or is no text, is refused where the data is read too', () => {
    const asked = auditAsked(new URLSearchParams()) ?? {};
    expect(auditQueryOf(asked)).toBeDefined();
    for (const name of Object.keys(asked)) {
      for (const value of [undefined, 1, '', {}, ['operator']]) {
        expect(auditQueryOf({ ...asked, [name]: value }), name).toBeUndefined();
      }
    }
  });
});
