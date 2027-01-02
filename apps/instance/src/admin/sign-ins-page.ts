// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **The Sign-ins page's body** (#5122, ADR 0130 D-7): who signed in, when and
 * how, and its filter.
 *
 * It is read to answer "was that me?" and to spot a sign-in nobody expected.
 * ⚠️ It is not a page of who rode or used the app when: it adds nothing up by
 * rider or by day, and it has no chart and no file to download. The kind of
 * device is what the app says of itself, and the page says so.
 *
 * ⚠️ A name is drawn by `rider-pages.ts` §`riderText`. An address holds the
 * filter and the place the next page goes on from, and never an account.
 */

import type { CountryFileUse } from '../auth/country-file.ts';
import { escapeHtml } from '../html.ts';
import { SIGN_IN_KINDS } from '../store/sign-ins.ts';
import type { SignInCount, SignInDevice, SignInKind, SignInRefusal } from '../store/sign-ins.ts';
import {
  SIGN_IN_WHO,
  type ListedSignIn,
  type SignInPlace,
  type SignInsPage,
  type SignInsQuery,
  type SignInWho,
} from '../store/sign-ins-page.ts';
import { card, readableMoment } from './pages.ts';
import { blockTable, inSeconds, riderText } from './rider-pages.ts';

export interface SignInsShown extends SignInsPage {
  readonly kind: 'page';
  /** Unix seconds. */
  readonly readAt: number;
  /** Whether this instance keeps a record of riders' sign-ins now. */
  readonly kept: boolean;
  /** Which file of countries it has in use. */
  readonly countries: CountryFileUse;
}

export interface SignInsView {
  readonly query: SignInsQuery;
  /** `unreadable`: nothing was read or written. `not-shown`: read, with its entry written, and then not drawn. */
  readonly shown: SignInsShown | { readonly kind: 'unreadable' | 'not-shown' };
}

export const SIGN_INS_INTRO_TEXT =
  'Sign-ins of the last 90 days, by riders and to these admin pages. One sign-in lasts up to 30 days, so this does not say who rode or used the app on a day. Opening this page is logged.';
export const SIGN_INS_CLAIM_TEXT =
  'The kind of device is what the app says of itself, and can be wrong. The country is where the connection came from, so with a VPN it is the VPN’s. The server keeps no internet address.';
export const SIGN_INS_NOT_KEPT_TEXT =
  'Riders’ sign-ins: not kept here. Sign-ins to the admin pages are in the operator log, and are shown.';
/** The records are off, and some of before are still kept. */
export const SIGN_INS_FROM_BEFORE_TEXT =
  'Riders’ sign-ins are not recorded now. Those from before are shown until they are 90 days old. Sign-ins to the admin pages are in the operator log, and are shown.';
export const SIGN_INS_OLDER_COUNTRIES_TEXT =
  'The newest file of countries could not be used. The one before it still is.';
export const SIGN_INS_NO_COUNTRIES_TEXT =
  'This server has no file of countries it can use, so the country of a new sign-in is unknown.';
export const NO_SIGN_INS_TEXT = 'There is no sign-in to show yet.';
export const NO_SIGN_IN_MATCHES_TEXT = 'No sign-in matches.';
export const SIGN_INS_UNREADABLE_TEXT =
  'The sign-ins could not be read. Nothing was changed. Try again.';
export const SIGN_INS_NOT_SHOWN_TEXT = 'The sign-ins could not be shown. Try again.';
export const FAILURES_HEADING = 'Failed sign-ins';
export const FAILURES_TEXT =
  'How many of riders’ sign-ins failed, or were left out of the list, in each hour, and why. Nothing is kept of who tried. Failed sign-ins to the admin pages are not counted here. Only the dates above narrow these.';
export const NO_FAILURES_TEXT = 'None.';

/** ADR 0130 D-4's credit, as DB-IP asks for it, and telling DB-IP nothing of this page. */
export const COUNTRY_CREDIT =
  '<a href="https://db-ip.com" rel="noreferrer noopener">IP Geolocation by DB-IP</a>';

/** ⚠️ *New device*, and never that an account was recovered: what is known is a code (ADR 0130 D-3). */
export const KIND_TEXT: Readonly<Record<SignInKind, string>> = {
  new_account: 'New account',
  new_device: 'New device, linked with a code',
  recovery_code: 'New device, with a recovery code',
  mailed_code: 'New device, with a mailed code',
  known_device: 'Known device',
  renewed: 'Renewed by the app itself',
  way_out: 'Suspended account, to export or delete',
  refused: 'Refused',
};
export const REFUSAL_TEXT: Readonly<Record<SignInRefusal, string>> = {
  key_revoked: 'Refused: the device was revoked',
  suspended: 'Refused: the account is suspended',
  registration_refused: 'Refused: the registration was refused',
};
export const DEVICE_TEXT: Readonly<Record<SignInDevice, string>> = {
  android_app: 'Android app',
  ios_app: 'iOS app',
  browser: 'Browser',
  unknown: 'Unknown',
};
export const COUNT_TEXT: Readonly<Record<SignInCount, string>> = {
  bad_signature: 'The signature was wrong',
  challenge: 'The sign-in was too old, or used before',
  registration_closed: 'A new account, with registration closed',
  unknown_key: 'A device no account has',
  past_limit: 'Left out of the list: too many for one account',
};
const WHO_TEXT: Readonly<Record<SignInWho, string>> = {
  riders: 'Riders',
  admins: 'The admin pages',
};
const ADMIN = 'Admin';
const UNKNOWN = 'Unknown';
const NOT_KEPT = 'Not kept';
const NONE = 'None';
const ADMIN_HOW: Readonly<Record<string, string>> = {
  passkey: 'With a passkey',
  code: 'With a one-time code',
};

const COLUMNS = ['Time', 'Who', 'How', 'Kind of device', 'Country', 'Passkey'] as const;

const DAY_SECONDS = 24 * 60 * 60;
const dayOf = (at: number): string => inSeconds(at).slice(0, 10);

/** A day as the form and an address write it, in Unix seconds, or `undefined`. */
function dayStart(text: string): number | undefined {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return undefined;
  const ms = Date.parse(`${text}T00:00:00.000Z`);
  // `2026-02-31` is read as a day in March by some.
  if (!Number.isFinite(ms) || ms < 0 || dayOf(ms / 1000) !== text) return undefined;
  return ms / 1000;
}

const FIELDS = ['from', 'to', 'kind', 'country', 'who', 'after'] as const;
const PLACE = /^([1-9]\d{0,11})-(riders|admins)-([1-9]\d{0,14})$/;

/** What an address asks for: each field at most once and no other, or `undefined`. An empty one is not asked. */
export function signInsAsked(address: URLSearchParams): SignInsQuery | undefined {
  const names = [...address.keys()];
  if (new Set(names).size < names.length) return undefined;
  if (names.some((name) => !(FIELDS as readonly string[]).includes(name))) return undefined;
  const asked = (name: (typeof FIELDS)[number]): string | null =>
    (address.get(name) ?? '').trim() || null;
  const [first, last] = [asked('from'), asked('to')];
  const from = first === null ? null : dayStart(first);
  const to = last === null ? null : dayStart(last);
  const named = asked('kind');
  const kind = named === null ? null : SIGN_IN_KINDS.find((each) => each === named);
  const whose = asked('who');
  const who = whose === null ? null : SIGN_IN_WHO.find((each) => each === whose);
  const letters = asked('country');
  const country =
    letters === null
      ? null
      : /^[a-z]{2}$/i.test(letters)
        ? letters.toUpperCase()
        : letters.toLowerCase() === 'unknown'
          ? 'unknown'
          : undefined;
  const further = asked('after');
  const after = further === null ? null : placeOf(further);
  if (
    from === undefined ||
    to === undefined ||
    kind === undefined ||
    who === undefined ||
    country === undefined ||
    after === undefined
  ) {
    return undefined;
  }
  return { from, until: to === null ? null : to + DAY_SECONDS, kind, country, who, after };
}

function placeOf(text: string): SignInPlace | undefined {
  const [, at, who, id] = PLACE.exec(text) ?? [];
  const known = SIGN_IN_WHO.find((each) => each === who);
  return known === undefined ? undefined : { at: Number(at), who: known, id: Number(id) };
}

/** The address that asks for `query`, from `after`. */
function addressOf(query: SignInsQuery, after: SignInPlace | null): string {
  const fields = new URLSearchParams();
  if (query.from !== null) fields.set('from', dayOf(query.from));
  if (query.until !== null) fields.set('to', dayOf(query.until - DAY_SECONDS));
  if (query.kind !== null) fields.set('kind', query.kind);
  if (query.country !== null) fields.set('country', query.country);
  if (query.who !== null) fields.set('who', query.who);
  if (after !== null) fields.set('after', `${String(after.at)}-${after.who}-${String(after.id)}`);
  const text = fields.toString();
  return text === '' ? '/admin/sign-ins' : `/admin/sign-ins?${text}`;
}

const option = (value: string, label: string, chosen: boolean): string =>
  `<option value="${value}"${chosen ? ' selected' : ''}>${escapeHtml(label)}</option>`;

const choice = <T extends string>(
  name: string,
  label: string,
  every: string,
  values: readonly T[],
  words: Readonly<Record<T, string>>,
  chosen: T | null,
  hint = '',
): string => `<div><label for="sign-ins-${name}">${label}</label>
<select id="sign-ins-${name}" name="${name}"${hint === '' ? '' : ` aria-describedby="${hint}"`}>
${[option('', every, chosen === null), ...values.map((value) => option(value, words[value], chosen === value))].join('\n')}
</select></div>`;

const day = (name: string, label: string, value: string): string =>
  `<div><label for="sign-ins-${name}">${label}</label>
<input type="date" id="sign-ins-${name}" name="${name}" value="${value}" aria-describedby="sign-ins-days-hint"></div>`;

const filter = ({ from, until, kind, country, who }: SignInsQuery): string =>
  card(`<form method="get" action="/admin/sign-ins" class="band" autocomplete="off" aria-label="Find sign-ins">
${day('from', 'From', from === null ? '' : dayOf(from))}
${day('to', 'To', until === null ? '' : dayOf(until - DAY_SECONDS))}
${choice('kind', 'How', 'Every way', SIGN_IN_KINDS, KIND_TEXT, kind, 'sign-ins-country-hint')}
<div><label for="sign-ins-country">Country</label>
<input type="text" id="sign-ins-country" name="country" value="${country ?? ''}" maxlength="7" autocapitalize="characters" spellcheck="false" aria-describedby="sign-ins-country-hint"></div>
${choice('who', 'Who', 'Everybody', SIGN_IN_WHO, WHO_TEXT, who)}
<button type="submit" class="primary">Show sign-ins</button>
<p class="hint"><span id="sign-ins-country-hint">A country is two letters, such as GB, or unknown. Choosing one, or a way of signing in, leaves out the admin pages’ sign-ins.</span> <span id="sign-ins-days-hint">Days are in UTC.</span></p>
</form>`);

function cellsOf(signIn: ListedSignIn): readonly string[] {
  if (signIn.who === 'admins') {
    const { how, passkeyId } = signIn;
    return [
      ADMIN,
      ADMIN_HOW[how ?? ''] ?? NOT_KEPT,
      NOT_KEPT,
      NOT_KEPT,
      passkeyId === null
        ? how === 'code'
          ? NONE
          : NOT_KEPT
        : `<code>${escapeHtml(passkeyId)}</code>`,
    ];
  }
  const { accountId, displayName, kind, why, device, country } = signIn;
  return [
    `<a href="/admin/riders/${encodeURIComponent(accountId)}">${riderText(displayName)}</a> <code>${escapeHtml(accountId)}</code>`,
    why === null ? KIND_TEXT[kind] : REFUSAL_TEXT[why],
    DEVICE_TEXT[device],
    country === 'unknown' ? UNKNOWN : escapeHtml(country),
    NONE,
  ];
}

const counted = (n: number, one: string, many: string): string =>
  `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`;

function list(view: SignInsView): string {
  const { shown, query } = view;
  if (shown.kind !== 'page') {
    const text = shown.kind === 'unreadable' ? SIGN_INS_UNREADABLE_TEXT : SIGN_INS_NOT_SHOWN_TEXT;
    return `<p class="problem">${text}</p>`;
  }
  const read = `<span class="hint">Read ${readableMoment(inSeconds(shown.readAt))}.</span>`;
  const narrowed = addressOf({ ...query, after: null }, null) !== '/admin/sign-ins';
  const first =
    query.after === null
      ? []
      : [`<p><a href="${escapeHtml(addressOf(query, null))}">First page</a></p>`];
  if (shown.total === 0) {
    return [
      `<p class="count">${narrowed ? NO_SIGN_IN_MATCHES_TEXT : NO_SIGN_INS_TEXT} ${read}</p>`,
      ...first,
    ].join('\n');
  }
  const matches = narrowed ? (shown.total === 1 ? ' matches' : ' match') : '';
  const credited =
    shown.countries !== 'none' ||
    shown.signIns.some((signIn) => signIn.who === 'riders' && signIn.country !== 'unknown');
  return [
    `<p class="count">${counted(shown.total, 'sign-in', 'sign-ins')}${matches}. ${String(shown.signIns.length)} on this page, newest first. ${read}</p>`,
    shown.signIns.length === 0
      ? '<p>There are no more sign-ins.</p>'
      : blockTable(
          'sign-ins-caption',
          'Sign-ins',
          COLUMNS,
          shown.signIns.map((signIn) => ({
            head: readableMoment(inSeconds(signIn.at)),
            cells: cellsOf(signIn),
          })),
          ' sign-ins',
        ),
    ...(shown.next === null
      ? []
      : [
          `<p class="pager"><a href="${escapeHtml(addressOf(query, shown.next))}">Older sign-ins</a></p>`,
        ]),
    ...first,
    `<p class="hint">${SIGN_INS_CLAIM_TEXT}${credited ? ` ${COUNTRY_CREDIT}` : ''}</p>`,
  ].join('\n');
}

function failures(view: SignInsView): string {
  const { shown, query } = view;
  if (shown.kind !== 'page' || query.after !== null || query.who === 'admins') return '';
  const { failures: lines, failureLines } = shown;
  if (!shown.kept && failureLines === 0) return '';
  const heading = `<h2>${FAILURES_HEADING}</h2>\n<p>${FAILURES_TEXT}</p>\n`;
  if (lines.length === 0) return card(`${heading}<p>${NO_FAILURES_TEXT}</p>`);
  const more =
    failureLines > lines.length
      ? `<p>The newest ${String(lines.length)} of ${failureLines.toLocaleString('en-GB')} lines. Choose dates to see the others.</p>\n`
      : '';
  return card(
    `${heading}${more}${blockTable(
      'failures-caption',
      FAILURES_HEADING,
      ['Hour from', 'Why', 'How many'],
      lines.map(({ hour, reason, count }) => ({
        head: readableMoment(inSeconds(hour)),
        cells: [COUNT_TEXT[reason], count.toLocaleString('en-GB')],
      })),
    )}`,
  );
}

const COUNTRY_NOTES: Readonly<Record<CountryFileUse, readonly string[]>> = {
  none: [SIGN_INS_NO_COUNTRIES_TEXT],
  newest: [],
  older: [SIGN_INS_OLDER_COUNTRIES_TEXT],
  unseen: [],
};

export function signInsBody(view: SignInsView): string {
  const { shown } = view;
  const notes =
    shown.kind !== 'page'
      ? []
      : !shown.kept
        ? [shown.ridersKept ? SIGN_INS_FROM_BEFORE_TEXT : SIGN_INS_NOT_KEPT_TEXT]
        : COUNTRY_NOTES[shown.countries];
  return `<p>${SIGN_INS_INTRO_TEXT}</p>
${notes.map((note) => `<p class="notice">${note}</p>\n`).join('')}${filter(view.query)}${card(list(view))}${failures(view)}`;
}
