// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The Sign-ins page (#5122, ADR 0130 D-6, D-7): what it lists, its filter, the
 * entry each opening leaves, and what is not kept. Who is let near the page is
 * `every-route.test.ts`'s. That nobody but the owner is answered by its data
 * route, and that an entry which cannot be written shows nobody, is
 * `riders-page.test.ts`'s.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  startModerationWorld,
  type ModerationWorld,
  type Rider,
} from '../moderation/moderation-testing.ts';
import { adminCode } from '../operator/commands.ts';
import { openDatabase } from '../store/node-sqlite.ts';
import { SIGN_IN_COUNTS, SIGN_IN_KEPT_SECONDS, SIGN_IN_KINDS } from '../store/sign-ins.ts';
import {
  adminBrowser,
  cookieOf,
  passkeySessionOn,
  type AdminBrowser,
  type AdminRequestOptions,
  type PasskeySession,
} from './admin-testing.ts';
import {
  COUNT_TEXT,
  COUNTRY_CREDIT,
  DEVICE_TEXT,
  KIND_TEXT,
  NO_FAILURES_TEXT,
  NO_SIGN_IN_MATCHES_TEXT,
  NO_SIGN_INS_TEXT,
  REFUSAL_TEXT,
  SIGN_INS_CLAIM_TEXT,
  SIGN_INS_FROM_BEFORE_TEXT,
  SIGN_INS_NO_COUNTRIES_TEXT,
  SIGN_INS_NOT_KEPT_TEXT,
  SIGN_INS_NOT_SHOWN_TEXT,
  SIGN_INS_OLDER_COUNTRIES_TEXT,
  SIGN_INS_UNREADABLE_TEXT,
} from './sign-ins-page.ts';

const PORT = 8788;
const MANY = { limit: 100_000, windowMs: 60_000 };
const PAGE = '/admin/sign-ins';
const DAY = 24 * 60 * 60;

let worlds: ModerationWorld[] = [];
afterEach(async () => {
  await Promise.all(worlds.map((each) => each.close()));
  worlds = [];
});

type StartOptions = NonNullable<Parameters<typeof startModerationWorld>[0]>;

async function world(options: StartOptions = {}): Promise<ModerationWorld> {
  const made = await startModerationWorld({
    unsynced: true,
    signInRecords: { countryOf: () => 'GB' },
    ...options,
    admin: {
      loopbackPort: PORT,
      riderPages: true,
      limits: { perAddress: MANY, overall: MANY, readsPerSession: MANY },
      ...options.admin,
    },
  });
  worlds.push(made);
  // What signing the world's own riders in left: each case says its own.
  run(made, 'delete from sign_in');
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
const nowOf = (made: ModerationWorld): number => Math.floor(made.clock.ms / 1000);

function run(made: ModerationWorld, sql: string, ...values: (string | number | null)[]): void {
  const database = openDatabase(made.path);
  try {
    database.prepare(sql).run(...values);
  } finally {
    database.close();
  }
}

/** The admins' own sign-ins changed in the log, which keeps every entry from a change: only as a test may. */
function changeAdmins(made: ModerationWorld, set: string): void {
  for (const { name } of found<{ name: string }>(
    made,
    `select name from sqlite_schema where type = 'trigger' and tbl_name = 'operator_log'`,
  )) {
    run(made, `drop trigger "${name}"`);
  }
  run(made, `update operator_log set ${set} where action = 'admin_sign_in'`);
}

function found<T>(made: ModerationWorld, sql: string): T[] {
  const database = openDatabase(made.path);
  try {
    return database.prepare(sql).all() as T[];
  } finally {
    database.close();
  }
}

interface Seed {
  readonly at: number;
  readonly kind?: string;
  readonly why?: string | null;
  readonly device?: string;
  readonly country?: string;
}

const seed = (made: ModerationWorld, rider: Rider, of: Seed): void => {
  run(
    made,
    'insert into sign_in (athlete_id, at, kind, why, device_key, device_kind, country) values (?, ?, ?, ?, ?, ?, ?)',
    rider.athleteId,
    of.at,
    of.kind ?? 'known_device',
    of.why ?? null,
    rider.device.publicKey,
    of.device ?? 'browser',
    of.country ?? 'unknown',
  );
};

const listings = (made: ModerationWorld) =>
  found<{ detail: string | null }>(
    made,
    `select detail from operator_log where action = 'sign_ins_listed' order by id`,
  ).map(({ detail }) => detail);

const read = async (
  made: ModerationWorld,
  session: PasskeySession,
  path = PAGE,
  options: AdminRequestOptions = {},
): Promise<{ status: number; body: string }> => {
  const answer = await local(made).send('GET', path, { cookie: session.token, ...options });
  return { status: answer.status, body: await answer.text() };
};

const textOf = (cell: string): string => cell.split(/<[^>]*>/).join('');

/** Each row of the table captioned `caption`, its cells as text. */
function tableOf(body: string, caption: string): string[][] {
  const [, rows = ''] =
    new RegExp(`id="${caption}"[\\s\\S]*?<tbody[^>]*>\\n([\\s\\S]*?)\\n</tbody>`).exec(body) ?? [];
  return rows === ''
    ? []
    : rows
        .split('\n')
        .map((row) =>
          [...row.matchAll(/<t[hd][^>]*>(.*?)<\/t[hd]>/g)].map(([, cell]) => textOf(cell ?? '')),
        );
}
const signInsOn = (body: string): string[][] => tableOf(body, 'sign-ins-caption');
const failuresOn = (body: string): string[][] => tableOf(body, 'failures-caption');
const momentOf = (at: number): string =>
  `${new Date(at * 1000).toISOString().slice(0, 16).replace('T', ' ')} UTC`;

describe('the Sign-ins page (#5122, ADR 0130 D-7)', () => {
  it('says of each sign-in when, who, how, the kind of device and the country, newest first, in words', async () => {
    const made = await world();
    const ada = await made.rider('Ada <b>');
    run(made, 'delete from sign_in');
    const at = nowOf(made) - 1_000;
    const said: string[][] = [];
    SIGN_IN_KINDS.forEach((kind, index) => {
      if (kind === 'refused') return;
      seed(made, ada, { at: at + index, kind });
      said.unshift([momentOf(at + index), KIND_TEXT[kind]]);
    });
    (['key_revoked', 'suspended', 'registration_refused'] as const).forEach((why, index) => {
      seed(made, ada, { at: at + 100 + index, kind: 'refused', why });
      said.unshift([momentOf(at + 100 + index), REFUSAL_TEXT[why]]);
    });
    (['android_app', 'ios_app', 'unknown'] as const).forEach((device, index) => {
      seed(made, ada, { at: at + 200 + index, device, country: 'NL' });
    });
    const session = await signedIn(made);
    const { status, body } = await read(made, session, `${PAGE}?who=riders`);
    expect(status).toBe(200);
    const rows = signInsOn(body);
    expect(rows.slice(0, 3).map((row) => row.slice(3))).toEqual([
      ['Unknown', 'NL', 'None'],
      ['iOS app', 'NL', 'None'],
      ['Android app', 'NL', 'None'],
    ]);
    expect(rows.slice(3).map(([time, , how]) => [time, how])).toEqual(said);
    expect(new Set(rows.slice(3).map((row) => row.slice(3).join()))).toEqual(
      new Set([`${DEVICE_TEXT.browser},Unknown,None`]),
    );
    expect(new Set(rows.map(([, who]) => who))).toEqual(
      new Set([`Ada &lt;b&gt; ${ada.athleteId}`]),
    );
    expect(body).toContain(`<a href="/admin/riders/${ada.athleteId}">`);
    // Nothing of which key it was, and no word that says an account was recovered or a rider seen.
    expect(body).not.toContain(ada.device.publicKey.slice(0, 8));
    expect(body).not.toMatch(/recovered|last seen|active/i);
    expect(body).toMatch(/<title>Sign-ins — [^<]*<\/title>/);
    expect(body).toContain('13 sign-ins match.');
    expect(body).toMatch(/Read <time /);
  });

  it('shows an admin’s own sign-ins from the operator log, and the passkey of each by the id the Passkeys page lists', async () => {
    const made = await world();
    const by = adminBrowser(made.instance.handler, { loopback: PORT });
    const { code } = await adminCode(
      { database: made.path, blobs: `${made.path}.blobs` },
      () => new Date(made.clock.ms),
    );
    expect(
      cookieOf(await by.send('POST', '/admin/sign-in', { form: { code } })),
      'a code of its own',
    ).not.toBe('');
    const session = await signedIn(made);
    const { body } = await read(made, session, `${PAGE}?who=admins`);
    const [{ id } = { id: '' }] = found<{ id: string }>(made, 'select id from admin_passkey');
    expect(id).toMatch(/^[0-9a-f]{16}$/);
    const rows = signInsOn(body).map((row) => row.slice(1));
    expect(rows[0]).toEqual(['Admin', 'With a passkey', 'Not kept', 'Not kept', id]);
    expect(rows.slice(1)).not.toHaveLength(0);
    for (const row of rows.slice(1)) {
      expect(row).toEqual(['Admin', 'With a one-time code', 'Not kept', 'Not kept', 'None']);
    }
    expect((await read(made, session, '/admin/passkeys')).body).toContain(`<code>${id}</code>`);
    // Where it is not to be: no other page that shows the log.
    expect((await read(made, session, '/admin/log')).body).not.toContain(id);
  });

  it('filters by days, kind, country and riders or admins, and says what it was asked', async () => {
    const made = await world();
    const ada = await made.rider('Ada');
    const ben = await made.rider('Ben');
    run(made, 'delete from sign_in');
    const midnight = Math.floor(nowOf(made) / DAY) * DAY;
    seed(made, ada, { at: midnight - 2 * DAY - 1, country: 'GB' });
    seed(made, ada, { at: midnight - 2 * DAY, country: 'GB', kind: 'renewed' });
    seed(made, ben, { at: midnight - DAY - 1, country: 'NL', kind: 'renewed' });
    seed(made, ben, { at: midnight - DAY });
    const day = (ago: number): string =>
      new Date((midnight - ago * DAY) * 1000).toISOString().slice(0, 10);
    const session = await signedIn(made);
    const times = async (query: string): Promise<number[]> => {
      const { status, body } = await read(made, session, `${PAGE}?${query}`);
      expect(status, query).toBe(200);
      const all = [2 * DAY + 1, 2 * DAY, DAY + 1, DAY];
      const shown = signInsOn(body);
      // The owner's own two, by a code and then by the passkey, are of no kind and from no country.
      const admins = shown.filter(([, who]) => who === 'Admin').length;
      expect(admins, query).toBe(query === 'who=admins' ? 2 : 0);
      const rows = shown.map(([time]) => time);
      return all.filter((ago) => rows.includes(momentOf(midnight - ago)));
    };
    expect(await times('who=riders')).toEqual([2 * DAY + 1, 2 * DAY, DAY + 1, DAY]);
    expect(await times(`from=${day(2)}&who=riders`)).toEqual([2 * DAY, DAY + 1, DAY]);
    expect(await times(`to=${day(2)}`)).toEqual([2 * DAY + 1, 2 * DAY, DAY + 1]);
    expect(await times(`from=${day(2)}&to=${day(2)}`)).toEqual([2 * DAY, DAY + 1]);
    expect(await times('kind=renewed')).toEqual([2 * DAY, DAY + 1]);
    expect(await times('country=gb')).toEqual([2 * DAY + 1, 2 * DAY]);
    expect(await times('country=unknown')).toEqual([DAY]);
    expect(await times('kind=renewed&country=NL')).toEqual([DAY + 1]);
    expect(await times('who=admins')).toEqual([]);
    const { body } = await read(
      made,
      session,
      `${PAGE}?from=${day(2)}&to=${day(1)}&kind=renewed&country=NL&who=riders`,
    );
    expect(body).toContain(`name="from" value="${day(2)}"`);
    expect(body).toContain(`name="to" value="${day(1)}"`);
    expect(body).toContain('<option value="renewed" selected>');
    expect(body).toContain('name="country" value="NL"');
    expect(body).toContain('<option value="riders" selected>');
    // What the form itself sends when nothing is chosen is the whole list.
    expect((await read(made, session, `${PAGE}?from=&to=&kind=&country=&who=`)).body).toContain(
      'sign-ins. ',
    );
    expect(listings(made).at(-1)).toBe('shown=2');
    expect(listings(made).at(-2)).toBe('shown=1,filtered');
  });

  it.each([
    'from=yesterday',
    'from=2026-02-31',
    'to=2026-13-01',
    'kind=marked',
    'country=GBR',
    'country=%3Cb%3E',
    'who=everybody',
    'after=marked',
    'after=1-riders-0',
    'after=0-riders-1',
    'account=marked',
    'kind=renewed&kind=refused',
  ])('refuses an address that asks for no list: %s', async (query) => {
    const made = await world();
    const { status, body } = await read(made, await signedIn(made), `${PAGE}?${query}`);
    expect(status).toBe(400);
    expect(body).toContain('There is no such list');
    expect(body).not.toContain('marked');
    expect(listings(made)).toEqual([]);
  });

  it('shows 50 at a time with the total, goes on in order to the end, and counts the riders of each page once each', async () => {
    const made = await world();
    const riders = [await made.rider('Ada'), await made.rider('Ben')];
    run(made, 'delete from sign_in');
    const at = nowOf(made) - 500;
    // Many of one second, so that a page ends among them.
    for (let each = 0; each < 120; each += 1) {
      seed(made, riders[each < 60 ? 0 : 1] as Rider, { at: at + Math.floor(each / 40) });
    }
    const session = await signedIn(made);
    const ids: string[] = [];
    let path: string | undefined = `${PAGE}?who=riders`;
    for (const size of [50, 50, 20]) {
      const { body } = await read(made, session, path);
      expect(body).toContain(`120 sign-ins match. ${String(size)} on this page`);
      ids.push(...signInsOn(body).map(([time, who]) => `${String(time)} ${String(who)}`));
      path = /href="(\/admin\/sign-ins\?[^"]*)">Older sign-ins/
        .exec(body)?.[1]
        ?.replaceAll('&amp;', '&');
      expect(path === undefined).toBe(size === 20);
      expect(body.includes('>First page<')).toBe(ids.length > 50);
      // The place is a time and a row, and never an account.
      if (path !== undefined)
        expect(path).toMatch(/^\/admin\/sign-ins\?who=riders&after=\d+-riders-\d+$/);
      for (const { athleteId } of riders) expect(path ?? '').not.toContain(athleteId);
    }
    const inOrder = found<{ at: number; name: string; id: string }>(
      made,
      `select s.at, a.display_name as name, a.id from sign_in s join athlete a on a.id = s.athlete_id order by s.at desc, s.id desc`,
    );
    expect(ids).toEqual(inOrder.map((row) => `${momentOf(row.at)} ${row.name} ${row.id}`));
    expect(listings(made)).toEqual(['shown=1,filtered', 'shown=2,filtered', 'shown=1,filtered']);
  });

  it('says so where the sign-ins cannot be read, shows nobody, and leaves a line of it', async () => {
    const made = await world();
    seed(made, await made.rider('Ada'), { at: nowOf(made) - 500 });
    const session = await signedIn(made);
    run(made, 'alter table sign_in rename to elsewhere');
    const before = made.instance.lines.length;
    const { status, body } = await read(made, session, PAGE);
    expect(status).toBe(503);
    expect(body).toContain(`<p class="problem">${SIGN_INS_UNREADABLE_TEXT}</p>`);
    expect(body).not.toContain('Ada');
    expect(made.instance.lines.slice(before).join('\n')).toContain('"event":"unhandled"');
  });

  it.each(['cannot be drawn', 'cannot be made an answer'])(
    'does not say that nothing was changed once its entry is written, where it %s',
    async (what) => {
      const made = await world();
      const session = await signedIn(made);
      // No such moment can be drawn.
      const at = what === 'cannot be drawn' ? 1e15 : nowOf(made) - 500;
      seed(made, await made.rider('Ada'), { at });
      const real = JSON.stringify;
      const spy = vi.spyOn(JSON, 'stringify').mockImplementation((...given: unknown[]) => {
        const [value] = given;
        if (at !== 1e15 && typeof value === 'object' && value !== null && 'signIns' in value) {
          throw new RangeError('Invalid string length');
        }
        return real(...(given as Parameters<typeof real>));
      });
      const { status, body } = await read(made, session, PAGE).finally(() => {
        spy.mockRestore();
      });
      expect(status).toBe(503);
      expect(listings(made)).toEqual(['shown=1']);
      expect(body).toContain(`<p class="problem">${SIGN_INS_NOT_SHOWN_TEXT}</p>`);
      expect(body).not.toContain('Nothing was changed');
      expect(body).not.toContain('Ada');
    },
  );

  it('says a field’s hint at the field itself', async () => {
    const made = await world();
    const { body } = await read(made, await signedIn(made), PAGE);
    const hintOf = (name: string): string => {
      const field = new RegExp(`<(?:input|select)[^>]* id="sign-ins-${name}"[^>]*>`).exec(
        body,
      )?.[0];
      const hint = /aria-describedby="([^"]*)"/.exec(field ?? '')?.[1] ?? 'none';
      return new RegExp(`id="${hint}">([^<]*)<`).exec(body)?.[1] ?? 'none';
    };
    for (const name of ['from', 'to']) expect(hintOf(name), name).toBe('Days are in UTC.');
    for (const name of ['country', 'kind']) {
      expect(hintOf(name), name).toMatch(/^A country is two letters.* leaves out the admin pages/);
    }
  });

  it('counts the riders it shows towards the last 24 hours’ number', async () => {
    const made = await world();
    seed(made, await made.rider('Ada'), { at: nowOf(made) - 500 });
    const session = await signedIn(made);
    run(
      made,
      `insert into operator_log (at, source, action, outcome, detail) values (?, 'cli', 'riders_listed', 'done', 'shown=199')`,
      nowOf(made) - 60,
    );
    const reached = () =>
      found<{ detail: string }>(
        made,
        `select detail from operator_log where action = 'riders_shown'`,
      ).map(({ detail }) => detail);
    // The control: 199 are not 200, and a page that shows no rider adds none.
    await read(made, session, `${PAGE}?who=admins`);
    expect(reached()).toEqual([]);
    await read(made, session, `${PAGE}?kind=known_device`);
    expect(listings(made)).toEqual(['shown=0,filtered', 'shown=1,filtered']);
    expect(reached()).toEqual(['reached_200']);
  });

  it('shows riders’ and admins’ together in one order, across a page’s end', async () => {
    const made = await world();
    const ada = await made.rider('Ada');
    run(made, 'delete from sign_in');
    const session = await signedIn(made);
    const at = nowOf(made) - 100;
    changeAdmins(made, `at = ${String(at)}`);
    for (let each = 0; each < 52; each += 1) seed(made, ada, { at });
    const first = (await read(made, session)).body;
    const next = /href="([^"]*)">Older sign-ins/.exec(first)?.[1] ?? '';
    const rows = [...signInsOn(first), ...signInsOn((await read(made, session, next)).body)];
    const admins = found(made, `select id from operator_log where action = 'admin_sign_in'`).length;
    expect(rows).toHaveLength(52 + admins);
    expect(rows.filter(([, who]) => who === 'Admin')).toHaveLength(admins);
    expect(rows.slice(0, 52).every(([, who]) => who !== 'Admin')).toBe(true);
  });

  it('shows none older than 90 days, an admin’s in the operator log included', async () => {
    const made = await world();
    const ada = await made.rider('Ada');
    run(made, 'delete from sign_in');
    const session = await signedIn(made);
    const edge = nowOf(made) - SIGN_IN_KEPT_SECONDS;
    seed(made, ada, { at: edge });
    seed(made, ada, { at: edge + 1 });
    changeAdmins(made, `at = ${String(edge)}`);
    const { body } = await read(made, session);
    expect(signInsOn(body).map(([time]) => time)).toEqual([momentOf(edge + 1)]);
  });

  it('counts failures by the hour and the reason, newest first, by the days alone, and says of nobody who', async () => {
    const made = await world();
    const session = await signedIn(made);
    const hour = Math.floor(nowOf(made) / 3600) * 3600;
    SIGN_IN_COUNTS.forEach((reason, index) => {
      run(
        made,
        'insert into sign_in_count (hour, reason, count) values (?, ?, ?)',
        hour - index * 3600,
        reason,
        1_000 + index,
      );
    });
    const all = SIGN_IN_COUNTS.map((reason, index) => [
      momentOf(hour - index * 3600),
      COUNT_TEXT[reason],
      `1,00${String(index)}`,
    ]);
    expect(failuresOn((await read(made, session)).body)).toEqual(all);
    expect(failuresOn((await read(made, session, `${PAGE}?kind=renewed`)).body)).toEqual(all);
    expect((await read(made, session, `${PAGE}?who=admins`)).body).not.toContain('Failed sign-ins');
    for (let each = 10; each < 60; each += 1) {
      run(made, `insert into sign_in_count values (?, 'challenge', 1)`, hour - each * 3600);
    }
    const { body } = await read(made, session);
    expect(failuresOn(body)).toHaveLength(50);
    expect(body).toContain('The newest 50 of 55 lines.');
    const day = new Date((hour - 2 * DAY) * 1000).toISOString().slice(0, 10);
    const narrowed = failuresOn((await read(made, session, `${PAGE}?from=${day}&to=${day}`)).body);
    expect(narrowed.length).toBeGreaterThan(0);
    expect(narrowed.every(([time]) => time?.startsWith(day))).toBe(true);
  });

  it('says so when there is nothing yet, and when nothing matches', async () => {
    const made = await world();
    const session = await signedIn(made);
    changeAdmins(made, `action = 'admin_code_minted', detail = null, passkey_id = null`);
    const empty = (await read(made, session)).body;
    expect(empty).toContain(NO_SIGN_INS_TEXT);
    expect(empty).toContain(NO_FAILURES_TEXT);
    expect((await read(made, session, `${PAGE}?country=FR`)).body).toContain(
      NO_SIGN_IN_MATCHES_TEXT,
    );
    expect(listings(made)).toEqual(['shown=0', 'shown=0,filtered']);
  });

  it('says in its entry when it was opened by its address', async () => {
    const made = await world();
    const session = await signedIn(made);
    await read(made, session, PAGE, { site: 'none' });
    expect(listings(made)).toEqual(['shown=0,outside']);
  });
});

describe('what this server keeps, said on the page', () => {
  const noted = async (options: StartOptions) => {
    const made = await world(options);
    const { body } = await read(made, await signedIn(made));
    return {
      notKept: body.includes(SIGN_INS_NOT_KEPT_TEXT),
      noCountries: body.includes(SIGN_INS_NO_COUNTRIES_TEXT),
      credit: body.includes(COUNTRY_CREDIT),
      failures: body.includes('Failed sign-ins'),
      claim: body.includes(SIGN_INS_CLAIM_TEXT),
    };
  };

  it('with the records off, riders’ sign-ins are not kept here; with no file of countries, those are unknown; with one, DB-IP is credited', async () => {
    const claim = true;
    expect(await noted({ signInRecords: undefined })).toEqual({
      notKept: true,
      noCountries: false,
      credit: false,
      failures: false,
      claim,
    });
    expect(await noted({ signInRecords: {} })).toEqual({
      notKept: false,
      noCountries: true,
      credit: false,
      failures: true,
      claim,
    });
    expect(await noted({})).toEqual({
      notKept: false,
      noCountries: false,
      credit: true,
      failures: true,
      claim,
    });
  });

  it('with the records off and some kept from before, says that those are shown until they are 90 days old, whatever is asked for', async () => {
    const made = await world({ signInRecords: undefined });
    const ada = await made.rider('Ada');
    const session = await signedIn(made);
    const says = async (path = PAGE) => {
      const { body } = await read(made, session, path);
      return [SIGN_INS_NOT_KEPT_TEXT, SIGN_INS_FROM_BEFORE_TEXT].map((text) => body.includes(text));
    };
    expect(await says(), 'none kept').toEqual([true, false]);
    seed(made, ada, { at: nowOf(made) - SIGN_IN_KEPT_SECONDS });
    expect(await says(), 'one that is 90 days old').toEqual([true, false]);
    seed(made, ada, { at: nowOf(made) - SIGN_IN_KEPT_SECONDS + 60 });
    expect(await says()).toEqual([false, true]);
    expect((await read(made, session)).body).toContain('Ada');
    for (const query of ['who=admins', 'country=FR', 'after=1-riders-1']) {
      expect(await says(`${PAGE}?${query}`), query).toEqual([false, true]);
    }
  });

  it('with the records on, says nothing of records from before', async () => {
    const made = await world();
    seed(made, await made.rider('Ada'), { at: nowOf(made) - 500 });
    expect((await read(made, await signedIn(made))).body).not.toContain(SIGN_INS_FROM_BEFORE_TEXT);
  });

  it('says when the newest file of countries could not be used and the one before it still is', async () => {
    const shown = async (countryFile: 'newest' | 'older' | 'unseen') => {
      const made = await world({ admin: { countryFile } });
      return (await read(made, await signedIn(made))).body;
    };
    const older = await shown('older');
    expect(older).toContain(`<p class="notice">${SIGN_INS_OLDER_COUNTRIES_TEXT}</p>`);
    expect(older).not.toContain(SIGN_INS_NO_COUNTRIES_TEXT);
    // `unseen`: the file in use cannot be read now, and no newer one is known of.
    for (const use of ['newest', 'unseen'] as const) {
      const body = await shown(use);
      expect(body, use).not.toContain(SIGN_INS_OLDER_COUNTRIES_TEXT);
      expect(body, use).not.toContain(SIGN_INS_NO_COUNTRIES_TEXT);
    }
  });

  it('says whose failures it counts, and that one left out of the list is among them', async () => {
    const made = await world();
    const { body } = await read(made, await signedIn(made));
    expect(body).toContain(
      '<h2>Failed sign-ins</h2>\n<p>How many of riders’ sign-ins failed, or were left out of the list, in each hour, and why. Nothing is kept of who tried. Failed sign-ins to the admin pages are not counted here. Only the dates above narrow these.</p>',
    );
  });

  it('credits DB-IP for a country kept before the file was taken away', async () => {
    const made = await world({ signInRecords: {} });
    const ada = await made.rider('Ada');
    seed(made, ada, { at: nowOf(made), country: 'NL' });
    const session = await signedIn(made);
    expect((await read(made, session)).body).toContain(COUNTRY_CREDIT);
    expect(COUNTRY_CREDIT).toBe(
      '<a href="https://db-ip.com" rel="noreferrer noopener">IP Geolocation by DB-IP</a>',
    );
  });
});
