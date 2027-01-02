// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The Riders page (#5119, ADR 0130 D-6, D-7): what it lists, the entry each
 * look-up leaves, what one answer of the passkey can show, and that nobody but the
 * owner is answered by its data route. Who is let near the page itself is
 * `every-route.test.ts`'s.
 */

import { afterEach, describe, expect, it } from 'vitest';

import { sha256Hex } from '../auth/crypto.ts';
import type { Caller } from '../auth/identity.ts';
import { createHandler } from '../handler.ts';
import { escapeHtml } from '../html.ts';
import { testConfig } from '../instance-testing.ts';
import {
  codeOf,
  startModerationWorld,
  type ModerationWorld,
  type Rider,
} from '../moderation/moderation-testing.ts';
import { fakeRoomRouter } from '../operate/rooms-testing.ts';
import { adminCode } from '../operator/commands.ts';
import { json, type ClientInfo } from '../route-kit.ts';
import { madeRoom } from '../rooms/rooms-testing.ts';
import { ROUTES } from '../routes.ts';
import { sealedCall } from '../sealed/sealed-testing.ts';
import { openDatabase } from '../store/node-sqlite.ts';
import type { SqlStore } from '../store/sql-store.ts';
import type { Admin } from './admin.ts';
import {
  adminBrowser,
  changeOn,
  cookieOf,
  csrfOnPage,
  passkeySessionOn,
  steppedUpForm,
  type AdminBrowser,
  type AdminRequestOptions,
  type PasskeySession,
} from './admin-testing.ts';
import { DECISION_NOT_SHOWN_TEXT, TYPE_IT_AGAIN_TEXT, WAITING_SHOWN } from './pages.ts';
import { riderText } from './rider-pages.ts';
import { createRiderData } from './rider-routes.ts';
import { SIGN_INS_UNREADABLE_TEXT } from './sign-ins-page.ts';

const PORT = 8788;
const MANY = { limit: 100_000, windowMs: 60_000 };
const DATA = '/admin-data/riders';
const ONE = `${DATA}/{id}`;
const EMAIL = `${DATA}/{id}/email`;
const SIGN_INS = '/admin-data/sign-ins';
const SIGN_INS_ASKED = {
  from: null,
  until: null,
  kind: null,
  country: null,
  who: null,
  after: null,
};
const AUDIT_DATA = '/admin-data/audit';

let worlds: ModerationWorld[] = [];
afterEach(async () => {
  await Promise.all(worlds.map((each) => each.close()));
  worlds = [];
});

type StartOptions = NonNullable<Parameters<typeof startModerationWorld>[0]>;

async function world(options: StartOptions = {}): Promise<ModerationWorld> {
  const made = await startModerationWorld({
    unsynced: true,
    ...options,
    admin: {
      loopbackPort: PORT,
      riderPages: true,
      limits: { perAddress: MANY, overall: MANY, readsPerSession: MANY, searchesPerSession: MANY },
      ...options.admin,
    },
  });
  worlds.push(made);
  return made;
}

const local = (made: ModerationWorld): AdminBrowser =>
  adminBrowser(made.instance.handler, { loopback: PORT });
const paths = (made: ModerationWorld) => ({ database: made.path, blobs: `${made.path}.blobs` });
const clockOf = (made: ModerationWorld) => () => new Date(made.clock.ms);
const signedIn = (made: ModerationWorld, browser = local(made)): Promise<PasskeySession> =>
  passkeySessionOn(browser, paths(made), clockOf(made));

/** One statement on the database file, with its own connection: what it returned. */
function inFile<T = Record<string, unknown>>(
  made: ModerationWorld,
  sql: string,
  ...values: (string | number | null)[]
): T[] {
  const database = openDatabase(made.path);
  try {
    return database.prepare(sql).all(...values) as T[];
  } finally {
    database.close();
  }
}

/** `count` accounts written straight into the file, named and dated in order. */
function manyRiders(
  made: ModerationWorld,
  count: number,
  state: 'active' | 'pending' = 'active',
): void {
  const database = openDatabase(made.path);
  try {
    const add = database.prepare(
      `insert into athlete (id, display_name, created_at, registration_state) values (?, ?, ?, '${state}')`,
    );
    for (let index = 0; index < count; index += 1) {
      const n = String(index).padStart(4, '0');
      add.run(`many${n}`, `Many ${n}`, 1_000 + index);
    }
  } finally {
    database.close();
  }
}

const listings = (made: ModerationWorld) =>
  inFile<{ action: string; source: string; detail: string | null; outcome: string }>(
    made,
    `select action, source, detail, outcome from operator_log
     where action like '%\\_listed' escape '\\' or action = 'riders_shown' order by id`,
  );

/** The account ids Accounts lists as waiting, in the order it has them. */
const waitingOn = (body: string): string[] =>
  [
    ...(/<ul class="registrations items">([\s\S]*?)<\/ul>/.exec(body)?.[1] ?? '').matchAll(
      /Account <code>([^<]*)</g,
    ),
  ].map(([, id]) => id ?? '');

const read = async (
  browser: AdminBrowser,
  session: PasskeySession,
  path: string,
  options: AdminRequestOptions = {},
): Promise<{ status: number; body: string }> => {
  const answer = await browser.send('GET', path, { cookie: session.token, ...options });
  return { status: answer.status, body: await answer.text() };
};

const search = async (
  browser: AdminBrowser,
  session: PasskeySession,
  form: Record<string, string>,
  path = '/admin/riders/search',
): Promise<{ status: number; body: string }> => {
  const csrf = await csrfOnPage(browser, session.token, '/admin/status');
  const answer = await browser.send('POST', path, {
    cookie: session.token,
    form: { csrf, ...form },
  });
  return { status: answer.status, body: await answer.text() };
};

/** The account ids a page lists, in its order. */
const listed = (body: string): string[] =>
  [...body.matchAll(/<th scope="row".*<code>([^<]*)<\/code><\/th>/g)].map(([, id]) => id ?? '');

/** What a cell says, without its elements: read here, and drawn nowhere. */
const textOf = (cell: string): string => cell.split(/<[^>]*>/).join('');

/** One rider's row, as text. */
const rowOf = (body: string, id: string): string[] => {
  const row = body.split('\n').find((line) => line.includes(`<code>${id}</code>`)) ?? '';
  const [, name = '', shownId = ''] = /<th[^>]*>(.*) <code>([^<]*)<\/code><\/th>/.exec(row) ?? [];
  const cells = [...row.matchAll(/<td[^>]*>(.*?)<\/td>/g)].map(([, cell]) => cell ?? '');
  return [name, shownId, ...cells].map(textOf);
};

describe('the Riders page (#5119, ADR 0130 D-7)', () => {
  it('lists each account with its nine facts, and nothing it does not keep', async () => {
    const made = await world();
    const rider = await made.rider('Ada');
    const other = await made.rider('Ben');
    await made.as(other, 'POST', '/v1/moderation/reports', {
      athleteId: rider.athleteId,
      reason: 'a reported word',
    });
    inFile(
      made,
      'insert into report (athlete_id, target_athlete_id, reason, created_at) values (?, ?, ?, 5) returning id',
      other.athleteId,
      rider.athleteId,
      'a reported word',
    );
    inFile(
      made,
      'insert into report (athlete_id, target_athlete_id, reason, created_at, closed_at) values (?, ?, ?, 5, 6) returning id',
      other.athleteId,
      rider.athleteId,
      'a report closed since',
    );
    inFile(
      made,
      `insert into device_key (public_key, athlete_id, added_at, revoked_at) values ('gone', ?, 1, 2) returning public_key`,
      rider.athleteId,
    );
    inFile(
      made,
      `update athlete set joined_by = 'invitation', created_at = 1790000000, adult_confirmed_at = 7 where id = ? returning id`,
      rider.athleteId,
    );
    const open = inFile<{ n: number }>(
      made,
      'select count(*) as n from report where target_athlete_id = ? and closed_at is null',
      rider.athleteId,
    )[0]?.n;
    const session = await signedIn(made);
    const { status, body } = await read(local(made), session, '/admin/riders');
    expect(status).toBe(200);
    expect(rowOf(body, rider.athleteId)).toEqual([
      'Ada',
      rider.athleteId,
      'Active',
      '2026-09-21 14:13 UTC',
      'By invitation',
      'Not kept here',
      '1',
      String(open),
      'Confirmed',
    ]);
    expect(Number(open)).toBe(1);
    const [name, , state, , joined, , devices, reports, adult] = rowOf(body, other.athleteId);
    expect([name, state, joined, devices, reports, adult]).toEqual([
      'Ben',
      'Active',
      'Not kept',
      '1',
      '0',
      'Not confirmed',
    ]);
    expect(body).not.toContain('a reported word');
    expect(body).toMatch(/<title>Riders — [^<]*<\/title>/);
  });

  it('filters by state, and says suspended before anything else', async () => {
    const made = await world();
    const ids: Record<string, string> = {};
    for (const [state, registration, suspended] of [
      ['waiting', 'pending', null],
      ['active', 'active', null],
      ['suspended', 'pending', 9],
      ['refused', 'refused', null],
    ] as const) {
      const rider = await made.rider(state);
      ids[state] = rider.athleteId;
      inFile(
        made,
        'update athlete set registration_state = ?, suspended_at = ? where id = ? returning id',
        registration,
        suspended,
        rider.athleteId,
      );
    }
    const session = await signedIn(made);
    for (const [state, words] of [
      ['waiting', 'Waiting for approval'],
      ['active', 'Active'],
      ['suspended', 'Suspended'],
      ['refused', 'Refused'],
    ] as const) {
      const { body } = await read(local(made), session, `/admin/riders?state=${state}`);
      const found = listed(body);
      expect(found, state).toContain(ids[state]);
      for (const id of found) expect(rowOf(body, id)[2], state).toBe(words);
      expect(listings(made).at(-1)?.detail, state).toBe(`shown=${String(found.length)},filtered`);
    }
  });

  it('shows 50 at a time, and goes on from the last account by its id, in either order, to the end', async () => {
    const made = await world();
    manyRiders(made, 120);
    const total = inFile<{ n: number }>(made, 'select count(*) as n from athlete')[0]?.n ?? 0;
    for (const [sort, order] of [
      ['newest', 'created_at desc, id'],
      ['name', 'display_name collate nocase, id'],
    ] as const) {
      const all: string[] = [];
      let path = `/admin/riders?sort=${sort}`;
      for (const size of [50, 50, total - 100]) {
        // A session of its own for each: past 200 riders shown, the one before is asked for its passkey.
        const { status, body } = await read(local(made), await signedIn(made), path);
        expect(status, path).toBe(200);
        expect(body).toContain(`${String(total)} riders. ${String(size)} on this page.`);
        const page = listed(body);
        expect(page).toHaveLength(size);
        all.push(...page);
        const next = /href="(\/admin\/riders\?[^"]*)">Next riders/.exec(body)?.[1];
        if (next === undefined) {
          expect(size).not.toBe(50);
          break;
        }
        path = next.replaceAll('&amp;', '&');
        // The place is an account's id, and never the name a sort goes by.
        expect(path).toBe(`/admin/riders?sort=${sort}&after=${String(page.at(-1))}`);
      }
      expect(all).toEqual(
        inFile<{ id: string }>(made, `select id from athlete order by ${order}`).map(
          ({ id }) => id,
        ),
      );
    }
    expect(listings(made).map(({ detail }) => detail)).toEqual(
      expect.arrayContaining(['shown=50', `shown=${String(total - 100)}`]),
    );
  });

  it('leaves nobody out and shows nobody twice where a page ends among accounts of one second, or of one name but for its case', async () => {
    const made = await world();
    manyRiders(made, 120);
    inFile(
      made,
      `update athlete set created_at = 1000 + cast(substr(id, 5, 3) as integer),
         display_name = (case when cast(substr(id, 8) as integer) % 2 then 'RIDER ' else 'rider ' end) || substr(id, 5, 3)
       where id like 'many%' returning id`,
    );
    for (const [sort, order] of [
      ['newest', 'created_at desc, id'],
      ['name', 'display_name collate nocase, id'],
    ] as const) {
      const all: string[] = [];
      let path: string | undefined = `/admin/riders?sort=${sort}`;
      while (path !== undefined && all.length < 200) {
        const { body } = await read(local(made), await signedIn(made), path);
        all.push(...listed(body));
        path = /href="(\/admin\/riders\?[^"]*)">Next riders/
          .exec(body)?.[1]
          ?.replaceAll('&amp;', '&');
      }
      expect(all).toEqual(
        inFile<{ id: string }>(made, `select id from athlete order by ${order}`).map(
          ({ id }) => id,
        ),
      );
    }
  });

  it('offers no page after a last one of exactly 50', async () => {
    const made = await world();
    manyRiders(made, 50);
    const { body } = await search(local(made), await signedIn(made), { words: 'Many' });
    expect(listed(body)).toHaveLength(50);
    expect(body).not.toContain('Next riders');
  });

  it('keeps the filter and the search together, in its form and on the next page', async () => {
    const made = await world();
    manyRiders(made, 120);
    inFile(
      made,
      `update athlete set suspended_at = 9 where id like 'many%' and id < 'many0060' returning id`,
    );
    const session = await signedIn(made);
    const first = await search(local(made), session, { words: 'Many', state: 'suspended' });
    expect(first.body).toContain('60 riders match. 50 on this page.');
    const form = /<form [^>]*aria-label="Find riders">[\s\S]*?<\/form>/.exec(first.body)?.[0] ?? '';
    expect(form).toContain('name="words" value="Many"');
    expect(form).toContain('<option value="suspended" selected>');
    const next = /<form [^>]*aria-label="Next riders">[\s\S]*?<\/form>/.exec(first.body)?.[0] ?? '';
    const fields = Object.fromEntries(
      [...next.matchAll(/name="(\w+)" value="([^"]*)"/g)].map(([, name, value]) => [name, value]),
    ) as Record<string, string>;
    expect(fields).toMatchObject({ words: 'Many', state: 'suspended', sort: 'newest' });
    const second = await search(local(made), session, fields);
    expect(second.body).toContain('60 riders match. 10 on this page.');
  });

  it('leads from the form with no words to the list’s own address, and reads nothing itself', async () => {
    const made = await world();
    const session = await signedIn(made);
    const csrf = await csrfOnPage(local(made), session.token, '/admin/status');
    for (const [form, address] of [
      [{ words: ' ', state: 'waiting', sort: 'name' }, '/admin/riders?state=waiting&sort=name'],
      [{ words: '', state: '', sort: 'newest' }, '/admin/riders?sort=newest'],
    ] as const) {
      const answer = await local(made).send('POST', '/admin/riders/search', {
        cookie: session.token,
        form: { csrf, ...form },
      });
      expect(answer.status).toBe(303);
      expect(answer.headers.get('location')).toBe(address);
    }
    expect(listings(made)).toEqual([]);
  });

  it('says so when the account the next page goes on from is gone, and logs a refusal', async () => {
    const made = await world();
    const session = await signedIn(made);
    const { status, body } = await read(local(made), session, '/admin/riders?after=gone');
    expect(status).toBe(410);
    expect(body).toContain('The list has changed since you opened it.');
    expect(listed(body)).toEqual([]);
    expect(listings(made)).toEqual([
      { action: 'riders_listed', source: 'admin_loopback', detail: null, outcome: 'refused' },
    ]);
  });

  it.each([
    '?words=Ada',
    '?search=Ada',
    '?q=',
    '?state=owner',
    '?sort=oldest',
    '?state=active&state=waiting',
    '?after=a&after=b',
    '?after=',
    '?after=a%20b',
    `?after=${'a'.repeat(129)}`,
  ])('refuses the address %s, reads nothing and logs nothing', async (query) => {
    const made = await world();
    const session = await signedIn(made);
    const { status, body } = await read(local(made), session, `/admin/riders${query}`);
    expect(status).toBe(400);
    expect(body).toContain('There is no such list');
    expect(body).not.toContain('Ada');
    expect(listings(made)).toEqual([]);
  });

  it('finds part of a name or a whole account id, with a search’s own signs read as letters', async () => {
    const made = await world();
    const ada = await made.rider('Ada 100% _x');
    const ben = await made.rider('Ben 1000');
    const cafe = await made.rider('Caf\u00e9');
    const session = await signedIn(made);
    const found = async (words: string): Promise<string[]> => {
      const { status, body } = await search(local(made), session, { words });
      expect(status, words).toBe(200);
      return listed(body).sort();
    };
    expect(await found('100')).toEqual([ada.athleteId, ben.athleteId].sort());
    expect(await found('100%')).toEqual([ada.athleteId]);
    expect(await found('_x')).toEqual([ada.athleteId]);
    expect(await found('  aDA ')).toEqual([ada.athleteId]);
    // Typed as a letter and an accent; kept as one character.
    expect(await found('Cafe\u0301')).toEqual([cafe.athleteId]);
    expect(await found(ben.athleteId)).toEqual([ben.athleteId]);
    expect(await found(ben.athleteId.slice(0, 31))).toEqual([]);
    expect(await found('\\')).toEqual([]);
    expect(listings(made).at(-1)).toEqual({
      action: 'riders_listed',
      source: 'admin_loopback',
      detail: 'shown=0,searched',
      outcome: 'done',
    });
    for (const words of ['a'.repeat(101), 'A\u0000da', 'A\tda', 'A\u0085da']) {
      const before = listings(made).length;
      expect((await search(local(made), session, { words })).status).toBe(400);
      expect(listings(made)).toHaveLength(before);
    }
  });

  it('goes on with a search by a form, whose words are in no address', async () => {
    const made = await world();
    manyRiders(made, 60);
    const session = await signedIn(made);
    const first = await search(local(made), session, { words: 'Many', sort: 'name' });
    expect(listed(first.body)).toHaveLength(50);
    expect(first.body).not.toMatch(/(?:href|action)="[^"]*Many/);
    const form = first.body.slice(first.body.lastIndexOf('<form'));
    const fields = Object.fromEntries(
      [...form.matchAll(/name="(\w+)" value="([^"]*)"/g)].map(([, name, value]) => [name, value]),
    ) as Record<string, string>;
    expect(fields).toMatchObject({ words: 'Many', sort: 'name', state: '', after: 'many0049' });
    const next = await search(local(made), session, fields);
    expect(listed(next.body)).toEqual(
      Array.from({ length: 10 }, (_, index) => `many00${String(50 + index)}`),
    );
  });

  it('draws the filter and the order asked for back into the form, and keeps both in the next page’s address', async () => {
    const made = await world();
    manyRiders(made, 60);
    const session = await signedIn(made);
    const { body } = await read(local(made), session, '/admin/riders?state=active&sort=name');
    expect(
      [...body.matchAll(/<option value="([^"]*)" selected>/g)].map(([, each]) => each),
    ).toEqual(['active', 'name']);
    expect(body).toContain('href="/admin/riders?state=active&amp;sort=name&amp;after=many0048"');
  });

  it('names each cell by its own column, for a screen reader and for the blocks of a narrow screen', async () => {
    const made = await world();
    const session = await signedIn(made);
    const { body } = await read(local(made), session, '/admin/riders');
    const heads = [...body.matchAll(/<th scope="col" role="columnheader">([^<]*)<\/th>/g)].map(
      ([, head]) => head,
    );
    expect(heads).toHaveLength(8);
    const rows = [...body.matchAll(/<tr role="row"><th scope="row"[^]*?<\/tr>/g)];
    // The owner and the moderator the world starts with, newest first.
    expect(rows).toHaveLength(2);
    const cells = [
      ...(rows[0]?.[0] ?? '').matchAll(/<td role="cell" data-label="([^"]*)">([^]*?)<\/td>/g),
    ];
    expect(cells.map(([, label]) => label)).toEqual(heads.slice(1));
    const said = Object.fromEntries(
      cells.map(([, label, cell]) => [label, textOf(cell ?? '')]),
    ) as Record<string, string>;
    const { 'Made on': day, ...rest } = said;
    expect(day).toMatch(/^\d{4}-\d\d-\d\d \d\d:\d\d UTC$/);
    expect(rest).toEqual({
      State: 'Active',
      'How it joined': 'Not kept',
      'Last signed in': 'Not kept here',
      'Working devices': '1',
      'Open reports': '0',
      '18 or over': 'Not confirmed',
    });
    // Every cell is counted above: none is without its role.
    expect(body.match(/<td/g)).toHaveLength(cells.length * rows.length);
  });

  it('draws whatever a rider wrote as text, with what cannot be seen as its number', async () => {
    const made = await world();
    const rider = await made.rider('Eve');
    const hostile = `</bdi><script>x()</script>" onfocus="x \u202e\u200b\u0007&amp;`;
    inFile(
      made,
      'update athlete set display_name = ? where id = ? returning id',
      hostile,
      rider.athleteId,
    );
    const session = await signedIn(made);
    const { body } = await read(local(made), session, '/admin/riders');
    expect(body).toContain(`">${riderText(hostile)}</a> <code>`);
    expect(riderText(hostile)).toBe(
      '<bdi>&lt;/bdi&gt;&lt;script&gt;x()&lt;/script&gt;&quot; onfocus=&quot;x <code>U+202E</code><code>U+200B</code><code>U+0007</code>&amp;amp;</bdi>',
    );
    expect(body).not.toContain('<script>x');
    // What was searched for is drawn back into its box, and out of it, no better.
    const searched = await search(local(made), session, { words: '"><script>x()</script>' });
    expect(searched.body).not.toContain('<script>x');
  });

  it('keeps no list to download and nothing for a browser to fill in', async () => {
    const made = await world();
    const session = await signedIn(made);
    const { body } = await read(local(made), session, '/admin/riders');
    expect(body).not.toMatch(/download|\.csv/i);
    const forms = [...body.matchAll(/<form [^>]*>/g)].map(([tag]) => tag);
    for (const form of forms.filter((tag) => tag.includes('/admin/riders'))) {
      expect(form).toContain('autocomplete="off"');
    }
    expect(/<input[^>]*name="words"[^>]*>/.exec(body)?.[0]).toContain('autocomplete="off"');
  });

  it('past the searches of a minute answers 429 and reads nothing, where the list still opens', async () => {
    const made = await world({
      admin: {
        limits: {
          perAddress: MANY,
          overall: MANY,
          searchesPerSession: { limit: 2, windowMs: 60_000 },
        },
      },
    });
    const session = await signedIn(made);
    const answers = [];
    for (let index = 0; index < 3; index += 1) {
      answers.push((await search(local(made), session, { words: 'Owner' })).status);
    }
    expect(answers).toEqual([200, 200, 429]);
    expect(listings(made)).toHaveLength(2);
    expect((await read(local(made), session, '/admin/riders')).status).toBe(200);
  });

  it('is cleared from the browser’s own copy by signing out', async () => {
    const made = await world();
    const session = await signedIn(made);
    const csrf = await csrfOnPage(local(made), session.token, '/admin/status');
    const out = await local(made).send('POST', '/admin/sign-out', {
      cookie: session.token,
      form: { csrf },
    });
    expect(out.headers.get('clear-site-data')).toBe('"cache"');
  });
});

describe('the entry a look-up leaves (#5119, ADR 0130 D-6)', () => {
  it.each([true, false])(
    'on Accounts and Rooms, with the pages about riders on or off (%s), on both listeners, how many it showed and whence it was opened',
    async (riderPages) => {
      const router = fakeRoomRouter();
      const made = await world({
        admin: { riderPages },
        operateRooms: router,
        registration: 'approval',
        config: { registration: 'approval' },
      });
      const waiting = await made.rider('Waiting');
      const host = await made.rider('Host');
      inFile(
        made,
        `update athlete set registration_state = 'active', activated_at = 1 where id = ? returning id`,
        host.athleteId,
      );
      const room = await madeRoom(made, host.token, { kind: 'group' });
      router.held.push({ roomId: room.roomId, phase: 'running', athleteIds: [host.athleteId] });
      for (const [browser, source] of [
        [local(made), 'admin_loopback'],
        [adminBrowser(made.instance.handler), 'admin_tunnel'],
      ] as const) {
        const session = await signedIn(made, browser);
        const before = listings(made).length;
        expect((await read(browser, session, '/admin/accounts')).body).toContain('Waiting');
        // The host rides in the room too, and is drawn as both.
        expect((await read(browser, session, '/admin/rooms', { site: 'none' })).body).toContain(
          'Host',
        );
        expect(listings(made).slice(before)).toEqual([
          { action: 'accounts_listed', source, detail: 'shown=1', outcome: 'done' },
          { action: 'rooms_listed', source, detail: 'shown=2,outside', outcome: 'done' },
        ]);
      }
      expect(waiting.athleteId).toBeDefined();
    },
  );

  it('says on the Riders page that it was opened from outside, and never what was searched for', async () => {
    const made = await world();
    const session = await signedIn(made);
    await read(local(made), session, '/admin/riders?state=active', { site: 'none' });
    expect(listings(made).at(-1)?.detail).toMatch(/^shown=\d+,filtered,outside$/);
  });

  /** From now on the log takes no entry of `action`. */
  const refuseEntry = (made: ModerationWorld, action: string): void => {
    const database = openDatabase(made.path);
    try {
      database.exec(
        `create trigger no_entry before insert on operator_log when new.action = '${action}' begin select raise(abort, 'refused'); end`,
      );
    } finally {
      database.close();
    }
  };

  it.each([
    ['/admin/riders', 'riders_listed', 500, 'Something went wrong'],
    ['/admin/sign-ins', 'sign_ins_listed', 503, SIGN_INS_UNREADABLE_TEXT],
    ['/admin/accounts', 'accounts_listed', 500, 'Something went wrong'],
    ['/admin/rooms', 'rooms_listed', 500, 'Something went wrong'],
  ])('that cannot be written: %s shows nobody', async (path, action, answer, text) => {
    const made = await world({ registration: 'approval', config: { registration: 'approval' } });
    await made.rider('Marked Rider');
    const session = await signedIn(made);
    refuseEntry(made, action);
    const { status, body } = await read(local(made), session, path);
    expect(status).toBe(answer);
    expect(body).toContain(text);
    expect(body).not.toContain('Marked Rider');
  });

  it('that cannot be written after a decision: the decision stands, nobody is shown, and the page does not say that nothing changed', async () => {
    const made = await world({ registration: 'approval', config: { registration: 'approval' } });
    const rider = await made.rider('To Approve');
    await made.rider('Still Waiting');
    const session = await signedIn(made);
    refuseEntry(made, 'accounts_listed');
    const answer = await changeOn(
      local(made),
      session,
      '/admin/accounts/approve',
      'registration_approve',
      {
        athleteId: rider.athleteId,
        reason: 'Known to the club',
      },
    );
    const body = await answer.text();
    expect(answer.status).toBe(200);
    expect(body).not.toContain('Still Waiting');
    expect(body).not.toContain('Nothing was changed');
    expect(body).toContain('Approved.');
    // The passkey would not help.
    expect(body).not.toContain('data-passkey="read"');
    expect(
      inFile(made, 'select registration_state from athlete where id = ?', rider.athleteId),
    ).toEqual([{ registration_state: 'active' }]);
  });

  it('that cannot be written after End room: the room is ended, and the page shows no other', async () => {
    const router = fakeRoomRouter();
    const made = await world({ operateRooms: router });
    for (const name of ['Shown One', 'Shown Two']) {
      const host = await made.rider(name);
      const room = await madeRoom(made, host.token, { kind: 'group' });
      router.held.push({ roomId: room.roomId, phase: 'running', athleteIds: [host.athleteId] });
    }
    const session = await signedIn(made);
    refuseEntry(made, 'rooms_listed');
    const roomId = router.held[0]?.roomId ?? '';
    const answer = await changeOn(local(made), session, '/admin/rooms/end', 'room_end', {
      roomId,
      reason: 'other',
      confirm: roomId.slice(0, 6),
    });
    const body = await answer.text();
    expect(answer.status).toBe(200);
    expect(body).toContain('The room was ended.');
    expect(body).toContain('The rooms could not be read');
    expect(body).not.toMatch(/Shown|data-passkey="read"/);
    expect(
      (await made.freshRead((store) => store.getPrivateRoom(roomId)))?.closedAt,
    ).not.toBeNull();
  });
});

describe('the day’s count of riders shown (#5119)', () => {
  /** One entry of a look-up made `ago` seconds before now. */
  const earlier = (made: ModerationWorld, shown: number, ago: number, action = 'riders_listed') =>
    inFile(
      made,
      `insert into operator_log (at, source, action, detail, outcome) values (?, 'admin_loopback', ?, ?, 'done') returning id`,
      Math.floor(made.clock.ms / 1000) - ago,
      action,
      `shown=${String(shown)},searched`,
    );
  const reached = (made: ModerationWorld) =>
    listings(made)
      .filter(({ action }) => action === 'riders_shown')
      .map(({ detail }) => detail);
  const DAY = 24 * 60 * 60;

  it('tells of each number once a day, over every session and a store opened anew, and forgets what is a day old', async () => {
    const made = await world();
    manyRiders(made, 60);
    earlier(made, 10_000, DAY);
    earlier(made, 100, 60, 'accounts_listed');
    earlier(made, 49, 60, 'rooms_listed');
    const first = await signedIn(made);
    // 199 with this page: not yet.
    await read(local(made), first, '/admin/riders');
    expect(reached(made)).toEqual([]);
    const second = await signedIn(made);
    const tokenSha256 = await sha256Hex(second.token);
    await made.freshRead((store) =>
      store.listRidersForOwner(
        {
          owner: { athleteId: made.owner.athleteId, ownerKey: made.owner.device.publicKey },
          tokenSha256,
          source: 'admin_loopback',
          at: Math.floor(made.clock.ms / 1000),
          outside: false,
          answerLasts: 900,
        },
        { state: null, sort: 'newest', search: null, after: null },
      ),
    );
    expect(reached(made)).toEqual(['reached_200']);
    // The day's count tells and does not stop: neither session has shown 200 itself.
    for (const session of [first, second]) {
      expect((await read(local(made), session, '/admin/riders')).status).toBe(200);
    }
    expect(reached(made)).toEqual(['reached_200']);
    earlier(made, 5_000, 60);
    await read(local(made), first, '/admin/riders');
    expect(reached(made)).toEqual(['reached_200', 'reached_1000', 'reached_5000']);
    // A day on, it is a new count.
    made.clock.ms += DAY * 1000;
    earlier(made, 160, 60);
    await read(local(made), await signedIn(made), '/admin/riders');
    expect(reached(made).slice(3)).toEqual(['reached_200']);
  });
});

describe('what one answer of the passkey can show (#5119, ADR 0132 D-2)', () => {
  /** What the pages have shown in all: the entries' own numbers. */
  const shownInAll = (made: ModerationWorld): number =>
    listings(made).reduce(
      (sum, { detail }) => sum + Number(/^shown=(\d+)/.exec(detail ?? '')?.[1] ?? 0),
      0,
    );
  /** As though the session had shown so many since its passkey answered. */
  const hasShown = async (
    made: ModerationWorld,
    session: PasskeySession,
    riders: number,
  ): Promise<void> => {
    inFile(
      made,
      'update admin_session set riders_shown = ? where token_sha256 = ? returning 1',
      riders,
      await sha256Hex(session.token),
    );
  };
  /** The check the page asks for, answered by the session's own passkey: where it leads. */
  const answerAgain = async (
    browser: AdminBrowser,
    session: PasskeySession,
  ): Promise<string | null> => {
    const csrf = await csrfOnPage(browser, session.token, '/admin/status');
    const asked = (await (
      await browser.send('POST', '/admin/read-check/options', {
        cookie: session.token,
        form: { csrf },
      })
    ).json()) as { rpId: string; challenge: string };
    const { credentialId, clientDataJSON, authenticatorData, signature } =
      await session.authenticator.assert({ ...asked, origin: browser.origin });
    const answer = await browser.send('POST', '/admin/read-check', {
      cookie: session.token,
      form: { csrf, credential: credentialId, clientDataJSON, authenticatorData, signature },
    });
    expect(answer.status, await answer.clone().text()).toBe(303);
    return answer.headers.get('location');
  };
  const ASKS =
    'This page shows information about riders. It asks for your passkey again every 15 minutes, and after 200 riders have been shown.';

  it('is 200, then no page about riders until it answers again, and 200 more, however often and whatever the day’s count has said', async () => {
    const made = await world();
    manyRiders(made, 60);
    const session = await signedIn(made);
    for (const round of [1, 2, 3]) {
      for (let page = 1; page <= 4; page += 1) {
        const { status, body } = await read(local(made), session, '/admin/riders');
        expect([status, listed(body).length], `${String(round)}, ${String(page)}`).toEqual([
          200, 50,
        ]);
      }
      expect(shownInAll(made)).toBe(round * 200);
      for (const path of ['/admin/accounts', '/admin/rooms', '/admin/log', '/admin/riders']) {
        const { status, body } = await read(local(made), session, path);
        expect(status, path).toBe(403);
        expect(body, path).toContain(ASKS);
      }
      const searched = await search(local(made), session, { words: 'many0001' });
      expect(searched.status).toBe(403);
      expect(searched.body).toContain('Your change or search was not made.');
      expect(shownInAll(made)).toBe(round * 200);
      expect(await answerAgain(local(made), session)).toBe('/admin/riders');
    }
  });

  it('is 249 at the most on Riders: a page of 50 opened at 199', async () => {
    const made = await world();
    manyRiders(made, 60);
    const session = await signedIn(made);
    for (let page = 1; page <= 3; page += 1) await read(local(made), session, '/admin/riders');
    for (let one = 1; one <= 49; one += 1) {
      await made.freshRead(async (store) =>
        store.listRidersForOwner(
          {
            owner: { athleteId: made.owner.athleteId, ownerKey: made.owner.device.publicKey },
            tokenSha256: await sha256Hex(session.token),
            source: 'admin_loopback',
            at: Math.floor(made.clock.ms / 1000),
            outside: false,
            answerLasts: 900,
          },
          { state: null, sort: 'newest', search: 'many0001', after: null },
        ),
      );
    }
    expect(shownInAll(made)).toBe(199);
    expect(listed((await read(local(made), session, '/admin/riders')).body)).toHaveLength(50);
    expect(shownInAll(made)).toBe(249);
    expect((await read(local(made), session, '/admin/riders')).status).toBe(403);
    expect(shownInAll(made)).toBe(249);
  });

  it('is not more for being asked for all at once: of many pages sent together at 199, one shows riders', async () => {
    const made = await world({
      registration: 'approval',
      config: { registration: 'approval' },
    });
    manyRiders(made, 60);
    await made.rider('Waiting');
    const paths = ['/admin/riders', '/admin/accounts', '/admin/riders?sort=name'];
    // Each kind of page goes first once.
    for (const first of [0, 1, 2]) {
      const session = await signedIn(made);
      await hasShown(made, session, 199);
      const before = listings(made).filter(({ action }) => action !== 'riders_shown').length;
      const answers = await Promise.all(
        Array.from({ length: 30 }, (_, index) =>
          read(local(made), session, paths[(first + index) % 3] ?? ''),
        ),
      );
      expect(answers.filter(({ status }) => status === 200)).toHaveLength(1);
      for (const { status, body } of answers) {
        if (status === 200) continue;
        expect(status).toBe(403);
        expect(body).toContain(ASKS);
        expect(body).not.toMatch(/Many 00|Waiting/);
      }
      expect(listings(made).filter(({ action }) => action !== 'riders_shown')).toHaveLength(
        before + 1,
      );
    }
  });

  it.each(['/admin/accounts', '/admin/rooms'])('nor for %s, sixty times at once', async (path) => {
    const router = fakeRoomRouter();
    const made = await world({
      registration: 'approval',
      config: { registration: 'approval' },
      operateRooms: router,
    });
    const host = await made.rider('Shown Host');
    for (let index = 0; index < 5; index += 1) await made.rider(`Shown ${String(index)}`);
    inFile(
      made,
      `update athlete set registration_state = 'active', activated_at = 1 where id = ? returning id`,
      host.athleteId,
    );
    const room = await madeRoom(made, host.token, { kind: 'group' });
    router.held.push({ roomId: room.roomId, phase: 'running', athleteIds: [host.athleteId] });
    const session = await signedIn(made);
    await hasShown(made, session, 199);
    const answers = await Promise.all(
      Array.from({ length: 60 }, () => read(local(made), session, path)),
    );
    expect(answers.filter(({ body }) => body.includes('Shown'))).toHaveLength(1);
    expect(answers.filter(({ status }) => status === 403)).toHaveLength(59);
    expect(listings(made).filter(({ action }) => action !== 'riders_shown')).toHaveLength(1);
  });

  it('nor for thirty searches at once, and those it stopped say that the search was not made', async () => {
    const made = await world();
    const session = await signedIn(made);
    await hasShown(made, session, 199);
    const answers = await Promise.all(
      Array.from({ length: 30 }, () => search(local(made), session, { words: 'Owner' })),
    );
    const stopped = answers.filter(({ status }) => status !== 200);
    expect(stopped).toHaveLength(29);
    for (const { status, body } of stopped) {
      expect(status).toBe(403);
      expect(body).toContain('Your change or search was not made.');
      expect(listed(body)).toEqual([]);
    }
  });

  const stateOf = (made: ModerationWorld, id: string): unknown =>
    inFile<{ registration_state: string }>(
      made,
      'select registration_state from athlete where id = ?',
      id,
    )[0]?.registration_state;
  const approval = { registration: 'approval', config: { registration: 'approval' } } as const;
  const decide = async (
    made: ModerationWorld,
    session: PasskeySession,
    decision: 'approve' | 'refuse',
    athleteId: string,
    reason = 'Known to the club',
    page = 1,
  ): Promise<{ status: number; body: string }> => {
    const answer = await changeOn(
      local(made),
      session,
      `/admin/accounts/${decision}${page === 1 ? '' : `?page=${String(page)}`}`,
      `registration_${decision}`,
      { athleteId, reason },
    );
    return { status: answer.status, body: await answer.text() };
  };
  /** The page a change is answered with where nobody may be shown: the check in their place. */
  const showsNobodyAndAsks = (body: string): void => {
    expect(body).toContain('data-passkey="read"');
    expect(body).toContain(ASKS);
    expect(body).not.toMatch(/Many \d|many\d|Shown|could not be read|was not made/);
  };

  it.each([
    [200, true],
    [200, false],
    [250, true],
    [250, false],
  ])(
    'does not stop a decision, which has an answer of its own: %i waiting, the pages about riders on: %s',
    async (waiting, riderPages) => {
      const made = await world({ ...approval, admin: { riderPages } });
      manyRiders(made, waiting, 'pending');
      const session = await signedIn(made);
      for (const [index, decision] of (['approve', 'refuse', 'approve'] as const).entries()) {
        const rider = `many000${String(index)}`;
        await hasShown(made, session, 190);
        const { status, body } = await read(local(made), session, '/admin/accounts');
        expect([status, body.includes(rider)]).toEqual([200, true]);
        // The list used the 200 up: nothing more is read, and the decision is made all the same.
        expect((await read(local(made), session, '/admin/accounts')).status).toBe(403);
        // Another page asks for the passkey in between: the check is to lead back to the decisions.
        expect((await read(local(made), session, '/admin/log')).status).toBe(403);
        const entries = listings(made).length;
        const answer = await decide(made, session, decision, rider);
        expect(answer.status).toBe(200);
        expect(answer.body).toContain(
          `<h1>Accounts</h1>\n<p class="notice" role="status" tabindex="-1" autofocus>${decision === 'approve' ? 'Approved.' : 'Refused.'}</p>\n<div class="panel">\n<p>${ASKS}`,
        );
        showsNobodyAndAsks(answer.body);
        expect(stateOf(made, rider)).toBe(decision === 'approve' ? 'active' : 'refused');
        // It showed nobody, so it is no entry; and it is not an answer to read with.
        expect(listings(made)).toHaveLength(entries);
        if (index === 0) {
          expect((await read(local(made), session, '/admin/riders')).status).toBe(
            riderPages ? 403 : 404,
          );
          expect((await read(local(made), session, '/admin/accounts')).status).toBe(403);
        }
        expect(await answerAgain(local(made), session)).toBe('/admin/accounts');
        made.clock.ms += 10_000;
        // Somebody else asks to join, so that as many wait as before.
        inFile(
          made,
          `insert into athlete (id, display_name, created_at, registration_state) values (?, 'Many 9999', 9000, 'pending') returning id`,
          `next${String(index)}`,
        );
      }
      expect(shownInAll(made)).toBe(WAITING_SHOWN * 3);
    },
  );

  it('nor one decision after another with no check to read between them: 40 waiting, twelve decided, each with its reason', async () => {
    const made = await world(approval);
    manyRiders(made, 40, 'pending');
    const session = await signedIn(made);
    await hasShown(made, session, 150);
    await read(local(made), session, '/admin/accounts');
    for (let index = 0; index < 12; index += 1) {
      const rider = `many${String(index).padStart(4, '0')}`;
      const answer = await decide(made, session, 'approve', rider, `Reason ${String(index)}`);
      expect([answer.status, stateOf(made, rider)], rider).toEqual([200, 'active']);
      if (index >= 4) showsNobodyAndAsks(answer.body);
      else expect(waitingOn(answer.body).at(-1)).toBe(`many${String(index + 10).padStart(4, '0')}`);
      made.clock.ms += 10_000;
    }
    expect(
      inFile<{ reason: string }>(made, 'select reason from moderation_log order by id').map(
        ({ reason }) => reason,
      ),
    ).toEqual(Array.from({ length: 12 }, (_, index) => `Reason ${String(index)}`));
    // The page that was opened and four after a decision: with the 150 before them, 200.
    expect(shownInAll(made)).toBe(5 * WAITING_SHOWN);
  });

  describe('Accounts, ten who wait at a time (#5119, ADR 0132, its amendment)', () => {
    const name = (index: number): string => `many${String(index).padStart(4, '0')}`;
    const from = (first: number, last: number): string[] =>
      Array.from({ length: last - first + 1 }, (_, index) => name(first + index));
    const linkTo = (body: string, label: string): string | undefined =>
      new RegExp(`<a href="([^"]*)">${label}</a>`).exec(body)?.[1];
    const countOn = (body: string): string | undefined =>
      /<p class="count">([^<]*)<\/p>/.exec(body)?.[1];

    it.each([0, 1, 10, 11, 200, 250])(
      'with %i waiting shows each once, oldest first, with an entry and a count for each page, and asks at 200',
      async (waiting) => {
        const made = await world(approval);
        manyRiders(made, waiting, 'pending');
        const session = await signedIn(made);
        const pages = Math.max(1, Math.ceil(waiting / WAITING_SHOWN));
        const seen: string[] = [];
        let next: string | undefined = '/admin/accounts';
        for (let page = 1; next !== undefined; page += 1) {
          let opened = await read(local(made), session, next);
          if (page === 21) {
            // Twenty pages are the 200 of one answer; the check leads back to the page asked for.
            expect(opened.status).toBe(403);
            showsNobodyAndAsks(opened.body);
            expect(await answerAgain(local(made), session)).toBe('/admin/accounts?page=21');
            opened = await read(local(made), session, next);
          }
          expect(opened.status, next).toBe(200);
          const here = waitingOn(opened.body);
          expect(here.length, next).toBeLessThanOrEqual(WAITING_SHOWN);
          expect(
            listings(made)
              .filter(({ action }) => action === 'accounts_listed')
              .at(-1),
          ).toEqual({
            action: 'accounts_listed',
            source: 'admin_loopback',
            detail: `shown=${String(here.length)}`,
            outcome: 'done',
          });
          expect(linkTo(opened.body, 'Previous riders')).toBe(
            page === 1
              ? undefined
              : page === 2
                ? '/admin/accounts'
                : `/admin/accounts?page=${String(page - 1)}`,
          );
          expect(linkTo(opened.body, 'First page')).toBe(page > 2 ? '/admin/accounts' : undefined);
          if (waiting === 0) expect(opened.body).toContain('Nobody is waiting for approval.');
          if (waiting > 10) {
            expect(countOn(opened.body)).toBe(
              `${String(waiting)} riders, the longest wait first. ${String(here.length)} on this page, page ${String(page)} of ${String(pages)}.`,
            );
          }
          seen.push(...here);
          next = linkTo(opened.body, 'Next riders');
          expect(next === undefined, String(page)).toBe(page === pages);
        }
        expect(seen).toEqual(from(0, waiting - 1));
        expect(shownInAll(made)).toBe(waiting);
      },
    );

    it.each([10, 11, 200, 250])(
      'with %i waiting a decision is answered with the page it was made on, where the next rider has moved up',
      async (waiting) => {
        const made = await world(approval);
        manyRiders(made, waiting, 'pending');
        const session = await signedIn(made);
        // The first of the first page.
        const first = await decide(made, session, 'approve', name(0));
        expect([first.status, stateOf(made, name(0))]).toEqual([200, 'active']);
        expect(waitingOn(first.body)).toEqual(from(1, Math.min(10, waiting - 1)));
        if (waiting < 200) return;
        // One in the middle of the third: its own page again, and one more from behind.
        const middle = await decide(made, session, 'refuse', name(24), 'Not known', 3);
        expect([middle.status, stateOf(made, name(24))]).toEqual([200, 'refused']);
        expect(waitingOn(middle.body)).toEqual([...from(21, 23), ...from(25, 31)]);
        expect(countOn(middle.body)).toContain(`page 3 of ${String(waiting / 10)}.`);
        expect(middle.body).toContain('action="/admin/accounts/approve?page=3"');
        expect(middle.body).toContain('action="/admin/accounts/refuse?page=3"');
        expect(listings(made).at(-1)?.detail).toBe('shown=10');
      },
    );

    it('goes to the page before when the last rider of the last page is decided', async () => {
      const made = await world(approval);
      manyRiders(made, 11, 'pending');
      const session = await signedIn(made);
      expect(waitingOn((await read(local(made), session, '/admin/accounts?page=2')).body)).toEqual([
        name(10),
      ]);
      const last = await decide(made, session, 'approve', name(10), 'Known', 2);
      expect([last.status, waitingOn(last.body)]).toEqual([200, from(0, 9)]);
      expect(last.body).toContain('Approved.');
      expect(last.body).toContain('action="/admin/accounts/approve"');
      expect(countOn(last.body)).toBe('10 riders, the longest wait first.');
    });

    it('keeps the page where a decision is refused, or its page asks for the passkey first', async () => {
      const made = await world(approval);
      manyRiders(made, 40, 'pending');
      const session = await signedIn(made);
      const blank = await decide(made, session, 'approve', name(20), '  ', 3);
      expect([blank.status, waitingOn(blank.body)]).toEqual([400, from(20, 29)]);
      const bare = await local(made).send('POST', '/admin/accounts/approve?page=3', {
        cookie: session.token,
        form: {
          csrf: /name="csrf" value="([0-9a-f]{64})"/.exec(blank.body)?.[1] ?? '',
          athleteId: name(20),
          reason: 'x',
        },
      });
      expect(bare.status).toBe(403);
      expect(await bare.text()).toContain('href="/admin/accounts?page=3"');
      expect(stateOf(made, name(20))).toBe('pending');
      await hasShown(made, session, 190);
      await read(local(made), session, '/admin/accounts');
      const answer = await decide(made, session, 'approve', name(20), 'Known', 3);
      expect(answer.status).toBe(200);
      showsNobodyAndAsks(answer.body);
      expect(await answerAgain(local(made), session)).toBe('/admin/accounts?page=3');
    });

    it.each(['approve', 'refuse'] as const)(
      'does not say that the decision (%s) was made where the rider still waits on another page than the one shown',
      async (decision) => {
        // A route that answers as a decision does and changes nothing.
        const routes = ROUTES.map((route) =>
          route.path === `/v1/moderation/registrations/{athleteId}/${decision}`
            ? { ...route, handle: () => Promise.resolve(json({ logId: 1 })) }
            : route,
        );
        const made = await world({ ...approval, routes });
        manyRiders(made, 40, 'pending');
        const { status, body } = await decide(
          made,
          await signedIn(made),
          decision,
          name(0),
          'Known',
          3,
        );
        expect([status, waitingOn(body)]).toEqual([200, from(20, 29)]);
        expect(stateOf(made, name(0))).toBe('pending');
        expect(body).toContain(escapeHtml(DECISION_NOT_SHOWN_TEXT));
        expect(body).not.toMatch(/autofocus>(Approved|Refused)\.</);
      },
    );

    it('takes what is no page’s number for the first page, and one past the end for the last', async () => {
      const made = await world(approval);
      manyRiders(made, 25, 'pending');
      const session = await signedIn(made);
      for (const [asked, first] of [
        ...['0', '-1', 'x', '1.5', '02', '1e1', '2&page=3', '9999999999', ''].map((each) => [
          each,
          0,
        ]),
        ['3', 20],
        ['999999999', 20],
      ] as const) {
        const { status, body } = await read(
          local(made),
          session,
          `/admin/accounts?page=${String(asked)}`,
        );
        expect([status, waitingOn(body)[0]], String(asked)).toEqual([200, name(Number(first))]);
      }
    });

    it('has every lock on every page of it', async () => {
      const made = await world(approval);
      manyRiders(made, 15, 'pending');
      const session = await signedIn(made);
      const path = '/admin/accounts?page=2';
      const entries = listings(made).length;
      for (const site of ['cross-site', 'same-site', null]) {
        const { status, body } = await read(local(made), session, path, { site });
        expect([status, waitingOn(body)], String(site)).toEqual([403, []]);
      }
      made.clock.ms += 14 * 60_000;
      await read(local(made), session, '/admin/status');
      made.clock.ms += 2 * 60_000;
      const stale = await read(local(made), session, path);
      expect([stale.status, waitingOn(stale.body)]).toEqual([403, []]);
      showsNobodyAndAsks(stale.body);
      expect(listings(made)).toHaveLength(entries);
      expect(await answerAgain(local(made), session)).toBe(path);
      expect(waitingOn((await read(local(made), session, path, { site: 'none' })).body)).toEqual(
        from(10, 14),
      );
      expect(listings(made).at(-1)?.detail).toBe('shown=5,outside');
    });
  });

  it('nor does a passkey that last answered more than 15 minutes ago', async () => {
    const made = await world(approval);
    manyRiders(made, 2, 'pending');
    const session = await signedIn(made);
    await read(local(made), session, '/admin/accounts');
    for (let minutes = 0; minutes < 15; minutes += 5) {
      made.clock.ms += 5 * 60_000;
      await read(local(made), session, '/admin/status');
    }
    expect((await read(local(made), session, '/admin/accounts')).status).toBe(403);
    const answer = await decide(made, session, 'approve', 'many0000');
    expect(answer.status).toBe(200);
    showsNobodyAndAsks(answer.body);
    expect(stateOf(made, 'many0000')).toBe('active');
    expect((await read(local(made), session, '/admin/accounts')).status).toBe(403);
  });

  it.each([true, false])(
    'nor End room, room after room, the pages about riders on: %s',
    async (riderPages) => {
      const router = fakeRoomRouter();
      const made = await world({ operateRooms: router, admin: { riderPages } });
      const session = await signedIn(made);
      for (const name of ['Shown One', 'Shown Two']) {
        const host = await made.rider(name);
        const room = await madeRoom(made, host.token, { kind: 'group' });
        router.held.push({ roomId: room.roomId, phase: 'running', athleteIds: [host.athleteId] });
      }
      for (const { roomId } of [...router.held]) {
        await hasShown(made, session, 199);
        expect((await read(local(made), session, '/admin/rooms')).body).toContain('Shown');
        expect((await read(local(made), session, '/admin/rooms')).status).toBe(403);
        const end = (confirm: string) =>
          changeOn(local(made), session, '/admin/rooms/end', 'room_end', {
            roomId,
            reason: 'other',
            confirm,
          });
        // A code typed wrong: not ended, said so, and still nobody shown.
        const wrong = await (await end('wrong')).text();
        expect(wrong).toContain('did not end the room');
        showsNobodyAndAsks(wrong);
        expect((await read(local(made), session, '/admin/log')).status).toBe(403);
        const answer = await end(roomId.slice(0, 6));
        const body = await answer.text();
        expect(answer.status).toBe(200);
        expect(body).toContain(
          `<h1>Rooms</h1>\n<p class="notice" role="status" tabindex="-1" autofocus>The room was ended.</p>\n<div class="panel">\n<p>${ASKS}`,
        );
        showsNobodyAndAsks(body);
        expect(
          (await made.freshRead((store) => store.getPrivateRoom(roomId)))?.closedAt,
        ).not.toBeNull();
        expect(await answerAgain(local(made), session)).toBe('/admin/rooms');
      }
    },
  );

  it('and where the check leads back to cannot be kept: the decision stands, and its page says so', async () => {
    const made = await world(approval);
    manyRiders(made, 200, 'pending');
    const session = await signedIn(made);
    await hasShown(made, session, 190);
    await read(local(made), session, '/admin/accounts');
    const database = openDatabase(made.path);
    try {
      database.exec(`create trigger not_kept before update of read_page on admin_session
        begin select raise(abort, 'not kept'); end`);
    } finally {
      database.close();
    }
    const answer = await decide(made, session, 'approve', 'many0000');
    expect(answer.status).toBe(200);
    expect(answer.body).toContain('Approved.');
    showsNobodyAndAsks(answer.body);
    expect(stateOf(made, 'many0000')).toBe('active');
  });

  it('lets nobody without the passkey decide or read on, and its answer to a read or to another change is none', async () => {
    const router = fakeRoomRouter();
    const made = await world({ ...approval, operateRooms: router });
    manyRiders(made, 200, 'pending');
    const states = () => inFile(made, 'select id, registration_state from athlete order by id');
    const before = states();
    const session = await signedIn(made);
    const browser = local(made);
    await hasShown(made, session, 190);
    await read(browser, session, '/admin/accounts');
    const csrf = await csrfOnPage(browser, session.token, '/admin/status');
    const fields = { athleteId: 'many0000', reason: 'Known to the club' };
    const send = async (path: string, form: Record<string, string>) => {
      const answer = await browser.send('POST', path, {
        cookie: session.token,
        form: { csrf, ...form },
      });
      return { status: answer.status, body: await answer.text() };
    };
    const room = { roomId: 'a'.repeat(32), reason: 'other', confirm: 'aaaaaa' };
    // The cookie alone; the answer to a check to read; and one made for another rider.
    const { rpId, challenge } = (await (
      await browser.send('POST', '/admin/read-check/options', {
        cookie: session.token,
        form: { csrf },
      })
    ).json()) as { rpId: string; challenge: string };
    const { credentialId, clientDataJSON, authenticatorData, signature } =
      await session.authenticator.assert({ rpId, challenge, origin: browser.origin });
    const toRead = { credential: credentialId, clientDataJSON, authenticatorData, signature };
    // Asked for last and sent first: a form that is refused uses the session's check up.
    const other = await steppedUpForm(browser, session, 'registration_approve', {
      ...fields,
      athleteId: 'many0001',
    });
    for (const [path, form] of [
      ['/admin/accounts/approve', { ...other, ...fields }],
      ['/admin/accounts/approve', fields],
      ['/admin/accounts/refuse', fields],
      ['/admin/rooms/end', room],
      ['/admin/accounts/approve', { ...fields, ...toRead }],
    ] as const) {
      const { status, body } = await send(path, form);
      expect(status, path).toBe(403);
      expect(body, path).toContain('Nothing was changed');
      expect(body, path).toContain(TYPE_IT_AGAIN_TEXT);
      expect(body, path).not.toMatch(/Many \d|many\d/);
    }
    expect(states()).toEqual(before);
    expect(router.asked).toEqual([]);
    expect((await read(browser, session, '/admin/accounts')).status).toBe(403);
    expect(shownInAll(made)).toBe(WAITING_SHOWN);
  });

  it('a decision with no reason, and one past the minute’s limit, say that what was typed is gone', async () => {
    const made = await world({
      ...approval,
      admin: {
        limits: {
          perAddress: MANY,
          overall: MANY,
          readsPerSession: { limit: 1, windowMs: 60_000 },
        },
      },
    });
    manyRiders(made, 1, 'pending');
    const session = await signedIn(made);
    const blank = await decide(made, session, 'approve', 'many0000', '   ');
    expect(blank.status).toBe(400);
    expect(blank.body).toContain(
      `a decision needs a reason, of at most 1,000 characters. ${TYPE_IT_AGAIN_TEXT}`,
    );
    const past = await decide(made, session, 'approve', 'many0000');
    expect(past.status).toBe(429);
    expect(past.body).toContain(`Nothing was changed. ${TYPE_IT_AGAIN_TEXT}`);
    expect(stateOf(made, 'many0000')).toBe('pending');
    // A page that was only opened had nothing typed in it.
    const opened = await read(local(made), session, '/admin/accounts');
    expect([opened.status, opened.body.includes(TYPE_IT_AGAIN_TEXT)]).toEqual([429, false]);
  });

  it('is each session’s own, and a new sign-in is a new answer', async () => {
    const made = await world();
    manyRiders(made, 60);
    const [one, other] = [await signedIn(made), await signedIn(made)];
    await hasShown(made, one, 199);
    await read(local(made), one, '/admin/riders');
    expect((await read(local(made), one, '/admin/riders')).status).toBe(403);
    expect((await read(local(made), other, '/admin/riders')).status).toBe(200);
    expect((await read(local(made), await signedIn(made), '/admin/riders')).status).toBe(200);
  });

  it('counts, stops and tells for Accounts with the pages about riders off, through a tunnel too', async () => {
    const made = await world({
      registration: 'approval',
      config: { registration: 'approval' },
      admin: { riderPages: false },
    });
    await made.rider('Waiting');
    for (const browser of [local(made), adminBrowser(made.instance.handler)]) {
      const session = await signedIn(made, browser);
      await hasShown(made, session, 199);
      const { status, body } = await read(browser, session, '/admin/accounts');
      expect(status).toBe(200);
      expect(body).toContain('Waiting');
      const next = await read(browser, session, '/admin/accounts');
      expect(next.status).toBe(403);
      expect(next.body).not.toContain('Waiting');
      expect(await answerAgain(browser, session)).toBe('/admin/accounts');
      expect((await read(browser, session, '/admin/accounts')).status).toBe(200);
    }
    inFile(
      made,
      `insert into operator_log (at, source, action, detail, outcome) values (?, 'admin_loopback', 'accounts_listed', 'shown=200', 'done') returning id`,
      Math.floor(made.clock.ms / 1000),
    );
    await read(local(made), await signedIn(made), '/admin/accounts');
    expect(listings(made).at(-1)).toMatchObject({ action: 'riders_shown', detail: 'reached_200' });
  });

  it('used up by pages sent beside a decision: the decision stands, and the page it is answered with shows nobody', async () => {
    const made = await world({ registration: 'approval', config: { registration: 'approval' } });
    const rider = await made.rider('To Approve');
    await made.rider('Still Waiting');
    const session = await signedIn(made);
    const database = openDatabase(made.path);
    try {
      database.exec(`create trigger used_up after insert on operator_log when new.action = 'registration_decided'
        begin update admin_session set passkey_answered_at = null; end`);
    } finally {
      database.close();
    }
    const answer = await changeOn(
      local(made),
      session,
      '/admin/accounts/approve',
      'registration_approve',
      { athleteId: rider.athleteId, reason: 'Known to the club' },
    );
    const body = await answer.text();
    expect(answer.status).toBe(200);
    expect(body).not.toContain('Still Waiting');
    expect(body).not.toContain('was not made');
    expect(body).toContain('autofocus>Approved.</p>');
    expect(listings(made)).toEqual([]);
    expect(
      inFile(made, 'select registration_state from athlete where id = ?', rider.athleteId),
    ).toEqual([{ registration_state: 'active' }]);
  });
});

describe('the data route the page reads (#5119, ADR 0130 D-3)', () => {
  const ASKED = { state: null, sort: 'newest', search: null, after: null };
  const NEWEST = { list: null, before: null };
  /** Every entry of both logs (#5123). */
  const EVERY_ENTRY = Object.fromEntries(
    ['from', 'to', 'log', 'who', 'action', 'outcome', 'before', 'words'].map((name) => [
      name,
      null,
    ]),
  );
  const LOOPBACK: ClientInfo = { address: null, listener: 'loopback' };

  /** `POST /admin-data/riders` in-process for `caller`, from a request that came as `client`. */
  const dispatch = async (
    made: ModerationWorld,
    caller: Caller,
    client: ClientInfo = LOOPBACK,
    [method, path] = ['POST', DATA],
    body: Record<string, unknown> = ASKED,
  ): Promise<{ status: number; body: unknown }> => {
    const pages = made.admin as Admin;
    const handler = createHandler({
      config: testConfig({ moderators: { owner: made.owner.device.publicKey } }),
      version: '9.8.7',
      notices: 'n',
      log: () => undefined,
      identity: made.identity,
      admin: {
        ...pages,
        handle: (_request, _body, _client, seam) =>
          seam.riders(method ?? '', path ?? '', client, { caller, outside: false, body }),
      },
    });
    const answer = await adminBrowser(handler, { loopback: PORT }).send('GET', '/admin');
    return { status: answer.status, body: await answer.json() };
  };

  const callerIn = async (rider: Rider, token: string): Promise<Caller> => ({
    athleteId: rider.athleteId,
    deviceKey: rider.device.publicKey,
    tokenSha256: await sha256Hex(token),
    standing: 'active',
  });

  /** The same call to each of the data routes that read, which are all to refuse it alike. */
  const dispatchEach = async (made: ModerationWorld, caller: Caller, client?: ClientInfo) => {
    const answers = [
      await dispatch(made, caller, client),
      await dispatch(made, caller, client, ['POST', ONE], { id: made.owner.athleteId, ...NEWEST }),
      await dispatch(made, caller, client, ['POST', EMAIL], { id: made.owner.athleteId }),
      await dispatch(made, caller, client, ['POST', SIGN_INS], SIGN_INS_ASKED),
      await dispatch(made, caller, client, ['POST', AUDIT_DATA], EVERY_ENTRY),
    ];
    for (const answer of answers) expect(answer).toEqual(answers[0]);
    return answers[0] as { status: number; body: unknown };
  };

  const refused = { status: 404, code: 'not_found' };
  const coded = ({ status, body }: { status: number; body: unknown }) => ({
    status,
    code: codeOf(body),
  });

  it('answers the owner, on the admin listener, in a session whose passkey is confirmed and just answered', async () => {
    const made = await world();
    const caller = await callerIn(made.owner, (await signedIn(made)).token);
    const { status, body } = await dispatch(made, caller);
    expect(status).toBe(200);
    expect(body).toMatchObject({ total: 2 });
  });

  it('refuses the owner a list of the two logs that is asked for with a field missing or of another kind (#5123)', async () => {
    const made = await world();
    const caller = await callerIn(made.owner, (await signedIn(made)).token);
    const audit = (body: Record<string, unknown>) =>
      dispatch(made, caller, LOOPBACK, ['POST', AUDIT_DATA], body);
    for (const body of [{}, { ...EVERY_ENTRY, log: 'both' }, { ...EVERY_ENTRY, words: 1 }]) {
      expect(coded(await audit(body))).toEqual({ status: 400, code: 'validation_failed' });
    }
    expect((await audit(EVERY_ENTRY)).status).toBe(200);
  });

  it('answers one of sixty calls made at once at 199', async () => {
    const made = await world();
    const session = await signedIn(made);
    inFile(made, 'update admin_session set riders_shown = 199 returning 1');
    const caller = await callerIn(made.owner, session.token);
    const answers = await Promise.all(Array.from({ length: 60 }, () => dispatch(made, caller)));
    expect(answers.filter(({ status }) => status === 200)).toHaveLength(1);
    expect(answers.filter(({ status }) => status === 404)).toHaveLength(59);
  });

  it('refuses the main listener, a request with no listener named, another method and another path', async () => {
    const made = await world();
    const caller = await callerIn(made.owner, (await signedIn(made)).token);
    for (const client of [
      { address: null },
      { address: '127.0.0.1', listener: undefined },
      { address: null, listener: 'main' } as unknown as ClientInfo,
    ]) {
      expect(coded(await dispatchEach(made, caller, client))).toEqual(refused);
    }
    for (const asked of [
      ['GET', DATA],
      ['POST', `${DATA}/`],
      ['POST', `${DATA}/${made.owner.athleteId}`],
      ['POST', '/v1/operate/status'],
    ]) {
      expect(coded(await dispatch(made, caller, LOOPBACK, asked as [string, string]))).toEqual(
        refused,
      );
    }
    expect(listings(made)).toEqual([]);
  });

  it('refuses a code’s session, one through the tunnel, one with an unconfirmed passkey, a stale one, one that is over and none', async () => {
    const made = await world();
    const { code } = await adminCode(paths(made), clockOf(made));
    const byCode = cookieOf(
      await local(made).send('POST', '/admin/sign-in', { form: { code } }),
      local(made).cookieName,
    );
    const tunnel = await signedIn(made, adminBrowser(made.instance.handler));
    const unconfirmed = await passkeySessionOn(local(made), paths(made), clockOf(made), {
      confirm: false,
    });
    for (const token of [byCode ?? '', tunnel.token, unconfirmed.token, 'A'.repeat(43)]) {
      expect(coded(await dispatchEach(made, await callerIn(made.owner, token)))).toEqual(refused);
    }
    for (const [column, change] of [
      ['passkey_answered_at', '- 900'],
      ['passkey_answered_at', '+ 60'],
      ['last_seen_at', '- 900'],
      ['expires_at', '- 7200'],
    ] as const) {
      const session = await signedIn(made);
      const caller = await callerIn(made.owner, session.token);
      expect((await dispatch(made, caller)).status).toBe(200);
      inFile(
        made,
        `update admin_session set ${column} = ${column} ${change} where token_sha256 = ? returning 1`,
        caller.tokenSha256,
      );
      expect(coded(await dispatchEach(made, caller)), `${column} ${change}`).toEqual(refused);
    }
  });

  it('refuses the deputy and a rider, by the owner’s own session or as themselves', async () => {
    const made = await world();
    const rider = await made.rider('Rider');
    const { token } = await signedIn(made);
    const own = await callerIn(made.owner, token);
    for (const other of [made.deputy, rider]) {
      expect(coded(await dispatchEach(made, await callerIn(other, token)))).toEqual(refused);
      expect(coded(await dispatchEach(made, { ...own, athleteId: other.athleteId }))).toEqual(
        refused,
      );
    }
    expect((await dispatch(made, own)).status).toBe(200);
  });

  it('refuses by itself another account, another key, somebody who is not the owner or a passkey that has not just answered, where what comes after it would let both by', async () => {
    const made = await world();
    const own = await callerIn(made.owner, (await signedIn(made)).token);
    let reads = 0;
    let later = 0;
    let role: 'owner' | 'deputy' | undefined;
    const data = createRiderData({
      store: {
        findAdminSession: (tokenSha256: string) =>
          made.freshRead((store) => store.findAdminSession(tokenSha256)),
        listRidersForOwner: () => {
          reads += 1;
          return Promise.resolve({ riders: [], total: 0, next: null });
        },
      } as unknown as SqlStore,
      ownerKey: () => Promise.resolve(made.owner.device.publicKey),
      roleOf: () => Promise.resolve(role),
      now: () => Math.floor(made.clock.ms / 1000) + later,
      idleSeconds: 9_000,
      readCheckSeconds: 900,
      consentsInForce: () => Promise.resolve({ writeUps: false, tactics: false }),
      signIns: () => ({ kept: false, countries: 'none' }),
    });
    const statusFor = async (caller: Caller) =>
      (await data.answer('POST', DATA, { caller, outside: false, body: ASKED })).status;
    for (role of [undefined, 'deputy'] as const) expect(await statusFor(own)).toBe(404);
    role = 'owner';
    expect(await statusFor({ ...own, athleteId: made.deputy.athleteId })).toBe(404);
    expect(await statusFor({ ...own, deviceKey: made.deputy.device.publicKey })).toBe(404);
    for (later of [900, -1]) expect(await statusFor(own), String(later)).toBe(404);
    expect(reads).toBe(0);
    later = 899;
    expect(await statusFor(own)).toBe(200);
    expect(reads).toBe(1);
  });

  it('refuses a question that is none of its own, and says nothing of it', async () => {
    const made = await world();
    const caller = await callerIn(made.owner, (await signedIn(made)).token);
    for (const bad of [
      { ...ASKED, search: '' },
      { ...ASKED, search: 'marked'.repeat(20) },
      { ...ASKED, search: 'marked\u0000' },
      { ...ASKED, state: 'marked' },
      { ...ASKED, sort: 'marked' },
      { ...ASKED, after: 'marked marked' },
      {},
    ]) {
      const { status, body } = await dispatch(made, caller, LOOPBACK, ['POST', DATA], bad);
      expect(status).toBe(400);
      expect(JSON.stringify(body)).not.toContain('marked');
    }
    const place = { at: 5, who: 'riders', id: 5 };
    for (const bad of [
      { from: 'marked' },
      { from: -1 },
      { until: 1.5 },
      { kind: 'marked' },
      { country: 'marked' },
      { country: 'GB marked' },
      { country: 5 },
      { who: 'marked' },
      { after: 'marked' },
      { after: { ...place, who: 'marked' } },
      { after: { ...place, at: 'marked' } },
      { after: { ...place, id: -1 } },
      { from: undefined },
    ]) {
      const asked = { ...SIGN_INS_ASKED, ...bad };
      const { status, body } = await dispatch(made, caller, LOOPBACK, ['POST', SIGN_INS], asked);
      expect(status, JSON.stringify(bad)).toBe(400);
      expect(JSON.stringify(body)).not.toContain('marked');
    }
    const id = made.owner.athleteId;
    for (const bad of [
      { ...NEWEST },
      { ...NEWEST, id: 5 },
      { id },
      { id, list: 'marked', before: 5 },
      { id, list: 'log', before: null },
      { id, list: null, before: 5 },
      ...[0, -1, 1.5, 2 ** 53, '5', 'marked'].map((before) => ({ id, list: 'log', before })),
    ]) {
      const { status, body } = await dispatch(made, caller, LOOPBACK, ['POST', ONE], bad);
      expect(status, JSON.stringify(bad)).toBe(400);
      expect(JSON.stringify(body)).not.toContain('marked');
    }
    expect((await dispatch(made, caller, LOOPBACK, ['POST', EMAIL], {})).status).toBe(400);
    expect(inFile(made, `select 1 from operator_log where action like 'rider%'`)).toEqual([]);
  });

  it('is none at all with the pages about riders off', async () => {
    const made = await world({ admin: { riderPages: false } });
    const caller = await callerIn(made.owner, (await signedIn(made)).token);
    expect(made.admin?.riders).toBeUndefined();
    expect(coded(await dispatchEach(made, caller))).toEqual(refused);
  });

  it('is no route inside a sealed request, not even the owner’s', async () => {
    const made = await world();
    const sealed = async (method: string, path: string) => {
      const { status, reply, body } = await sealedCall(made, {
        method,
        path,
        token: made.owner.token,
        signer: made.owner.device.signingKey,
        ...(method === 'POST' ? { body: ASKED } : {}),
      });
      return { status, inner: reply?.status, body };
    };
    for (const method of ['GET', 'POST']) {
      const missing = await sealed(method, '/v1/no-such-route');
      expect(missing.inner).toBe(404);
      for (const path of [
        DATA,
        `${DATA}/${made.owner.athleteId}`,
        `${DATA}/${made.owner.athleteId}/email`,
      ]) {
        expect(await sealed(method, path), path).toEqual(missing);
      }
    }
  });
});

describe('what is planted appears nowhere it is not listed (#5119)', () => {
  it('words searched for are in no log line, problem, entry, title or address, and in no error', async () => {
    const made = await world();
    const session = await signedIn(made);
    const words = 'Zz-planted-words';
    const found = await search(local(made), session, { words });
    expect(found.body.split(words)).toHaveLength(2);
    expect(found.body).toContain(`value="${words}"`);
    expect(found.body).not.toMatch(
      new RegExp(`<title>[^<]*${words}|(?:href|action)="[^"]*${words}`),
    );
    // As an address or a form it should never be, and as one the log cannot take.
    const answers = [
      (await read(local(made), session, `/admin/riders?words=${words}`)).body,
      (await read(local(made), session, `/admin/riders?after=${words}`)).body,
      (await search(local(made), session, { words, sort: words })).body,
    ];
    inFile(made, 'drop trigger if exists none');
    const database = openDatabase(made.path);
    try {
      database.exec(
        `create trigger no_entry before insert on operator_log when new.action = 'riders_listed' begin select raise(abort, 'refused'); end`,
      );
    } finally {
      database.close();
    }
    const failed = await search(local(made), session, { words });
    expect(failed.status).toBe(500);
    answers.push(failed.body, (await read(local(made), session, '/admin/problems')).body);
    for (const answer of answers) expect(answer).not.toContain(words);
    expect(made.instance.lines.join('\n')).not.toContain(words);
    expect(JSON.stringify(inFile(made, 'select * from operator_log'))).not.toContain(words);
  });

  it('the account an entry is about is in nothing the log’s route, the app or the Log page returns', async () => {
    const made = await world();
    const session = await signedIn(made);
    const account = 'f'.repeat(32);
    inFile(
      made,
      `insert into operator_log (at, source, action, outcome, account_id) values (1, 'admin_loopback', 'rider_opened', 'done', ?) returning id`,
      account,
    );
    inFile(
      made,
      `insert into operator_log (at, source, action, detail, outcome) values (1, 'admin_loopback', 'riders_listed', 'shown=0', 'done') returning id`,
    );
    const { status, body } = await made.as(made.owner, 'GET', '/v1/operate/log');
    expect(status).toBe(200);
    expect(JSON.stringify(body)).toContain('rider_opened');
    expect(JSON.stringify(body)).not.toContain(account);
    expect(JSON.stringify(body)).not.toContain('account_id');
    const page = await read(local(made), session, '/admin/log');
    expect(page.status).toBe(200);
    expect(page.body).toContain('Riders looked up');
    expect(page.body).not.toContain(account);
    expect(
      JSON.stringify(await made.freshRead((store) => store.listOperatorLogPage(undefined, 100))),
    ).not.toContain(account);
  });

  /** What one rider's page shows, a column at a time (ADR 0130 D-7). */
  const ONE_RIDER = [
    'appeal.decided_at',
    'appeal.decision',
    'appeal.filed_at',
    'appeal.grounds',
    'appeal.id',
    'appeal.outcome',
    'appeal.statement_log_id',
    'athlete.created_at',
    'athlete.display_name',
    'athlete.health_data_consent_version',
    'athlete.health_data_consented_at',
    'athlete_hosted_consent.recorded_at',
    'athlete_tactics_consent.recorded_at',
    'athlete_username.username',
    'device_key.added_at',
    'device_key.revoked_at',
    'earlier_health_data_consent.consented_at',
    'earlier_health_data_consent.superseded_at',
    'earlier_health_data_consent.version',
    'moderation_log.action',
    'moderation_log.at',
    'moderation_log.id',
    'moderation_log.reason',
    'moderation_log.room_id',
    // Of the operator log nothing: an entry with a planted action is not in its own words.
    'report.closed_at',
    'report.created_at',
    'report.id',
    'report.outcome',
    'report.reason',
    'report.room_id',
  ];
  /** What the Audit log shows (#5123): a moderator's reason, and never a reporter's words or an appeal's. */
  const AUDIT = [
    'athlete.display_name',
    'moderation_log.action',
    'moderation_log.at',
    'moderation_log.id',
    'moderation_log.reason',
    'moderation_log.report_id',
    'moderation_log.room_id',
  ];
  /** Which columns each page may show a rider's own value of. ⚠️ A column nobody lists here fails. */
  const MAY_SHOW: Readonly<Record<string, readonly string[]>> = {
    '/admin/riders': ['athlete.created_at', 'athlete.display_name'],
    'a search': ['athlete.created_at', 'athlete.display_name'],
    '/admin/accounts': ['athlete.created_at', 'athlete.display_name'],
    '/admin/rooms': ['athlete.display_name'],
    'one rider': ONE_RIDER,
    'one rider, with *Show*': [...ONE_RIDER, 'recovery_email.address'].sort(),
    '/admin/sign-ins': [
      'athlete.display_name',
      'sign_in.at',
      'sign_in.country',
      'sign_in_count.hour',
    ],
    // Of the operator log no word, as on one rider's page: what is planted is not in the log's own.
    '/admin/audit': [...AUDIT, 'operator_log.at', 'operator_log.id'],
    'a search of the audit log': AUDIT,
    '/admin/log': [],
    '/admin/status': [],
    '/admin/problems': [],
  };
  /** What decides which rows a page has, and is no rider's own words or times. */
  const DECIDES = ['athlete.id', 'athlete.registration_state', 'athlete.joined_by'];

  it('a value in every column of every table is on no page but where that page lists it', async () => {
    const router = fakeRoomRouter();
    const made = await world({ operateRooms: router });
    const host = await made.rider('Host');
    const waiting = await made.rider('Waiting');
    const room = await madeRoom(made, host.token, { kind: 'group' });
    router.held.push({ roomId: room.roomId, phase: 'running', athleteIds: [host.athleteId] });
    const session = await signedIn(made);

    interface Column {
      readonly name: string;
      readonly type: string;
      readonly hidden: number;
    }
    /** Each planted value, as a page could draw it, by its column. */
    const planted = new Map<string, readonly string[]>();
    let numbers = 0;
    const markFor = (column: string, type: string): string | number | Uint8Array => {
      if (/^(integer|real)$/i.test(type)) {
        numbers += 1;
        // A day of its own from the year 2100 on, so that it is found as a number and as a date.
        const at = 4_102_444_800 + numbers * 86_400;
        planted.set(column, [
          ...(planted.get(column) ?? []),
          String(at),
          new Date(at * 1000).toISOString().slice(0, 10),
        ]);
        return at;
      }
      const text = `planted-${column}`;
      planted.set(column, [text]);
      return /^blob$/i.test(type) ? new TextEncoder().encode(text) : text;
    };
    const database = openDatabase(made.path);
    try {
      database.exec('pragma foreign_keys = off; pragma ignore_check_constraints = on;');
      const names = (type: string): string[] =>
        (
          database.prepare(`select name from sqlite_master where type = ?`).all(type) as {
            name: string;
          }[]
        ).map(({ name }) => name);
      for (const trigger of names('trigger')) database.exec(`drop trigger "${trigger}"`);
      for (const table of names('table')) {
        if (table.startsWith('sqlite_') || table.startsWith('kysely_')) continue;
        const columns = (
          database.prepare(`pragma table_xinfo("${table}")`).all() as unknown as Column[]
        ).filter(({ hidden }) => hidden === 0);
        const athletes = new Set(
          (
            database.prepare(`pragma foreign_key_list("${table}")`).all() as {
              table: string;
              from: string;
            }[]
          )
            .filter((key) => key.table === 'athlete')
            .map(({ from }) => from),
        );
        for (const rider of [host, waiting]) {
          if (table === 'athlete') {
            const set = columns.filter(({ name }) => !DECIDES.includes(`athlete.${name}`));
            database
              .prepare(
                `update athlete set ${set.map(({ name }) => `"${name}" = ?`).join(', ')} where id = ?`,
              )
              .run(
                ...set.map(({ name, type }) =>
                  // Suspended, a rider is in no queue; with a hidden name, a room calls them by none.
                  ['suspended_at', 'display_name_hidden_at'].includes(name)
                    ? null
                    : markFor(`athlete.${name}`, type),
                ),
                rider.athleteId,
              );
            continue;
          }
          const values = columns.map(({ name, type }) =>
            athletes.has(name) ||
            name.endsWith('athlete_id') ||
            `${table}.${name}` === 'operator_log.account_id'
              ? rider.athleteId
              : markFor(`${table}.${name}`, type),
          );
          database
            .prepare(
              `insert or replace into "${table}" (${columns.map(({ name }) => `"${name}"`).join(', ')}) values (${columns.map(() => '?').join(', ')})`,
            )
            .run(...values);
        }
      }
      database
        .prepare(`update athlete set registration_state = 'pending' where id = ?`)
        .run(waiting.athleteId);
    } finally {
      database.close();
    }
    expect(planted.size).toBeGreaterThan(200);

    const shown = async (): Promise<{ status: number; body: string }> => {
      const answer = await changeOn(
        local(made),
        session,
        `/admin/riders/${waiting.athleteId}/email`,
        'rider_email',
        { athleteId: waiting.athleteId },
      );
      return { status: answer.status, body: await answer.text() };
    };
    for (const [page, may] of Object.entries(MAY_SHOW)) {
      const { status, body } =
        page === 'a search'
          ? await search(local(made), session, { words: 'planted' })
          : page === 'one rider'
            ? await read(local(made), session, `/admin/riders/${waiting.athleteId}`)
            : page === 'one rider, with *Show*'
              ? await shown()
              : page === 'a search of the audit log'
                ? await search(local(made), session, { words: 'planted' }, '/admin/audit/search')
                : await read(local(made), session, page);
      expect(status, page).toBe(200);
      const shows = [...planted]
        .filter(([, marks]) => marks.some((mark) => body.includes(mark)))
        .map(([column]) => column);
      expect(shows.sort(), page).toEqual(may);
    }
  });
});
