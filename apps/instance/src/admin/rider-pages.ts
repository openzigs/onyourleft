// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **The Riders page's body** (#5119, ADR 0130 D-7): the list of accounts, its
 * filter and its search.
 *
 * ⚠️ The title of the page is "Riders" and nothing else, whoever is searched
 * for: a title is in the browser's history and in the taskbar. What was
 * searched for goes in a form, never in an address. The one id an address may
 * hold is the last account of the page before.
 *
 * ⚠️ Everything a rider wrote is drawn by {@link riderText}, and nothing of it
 * in a script, a style or an address. There is no way to download the list.
 */

import { escapeHtml } from '../html.ts';
import type { ListedRider, RidersQuery, RiderState } from '../store/rider-admin.ts';
import { ADMIN_TIME_ZONE, card, readableMoment } from './pages.ts';
import { MAXIMUM_SEARCH_LENGTH } from './rider-routes.ts';

export interface RidersView {
  /** The session's token, for the search form. */
  readonly csrf: string;
  /** What was asked: the filter, the order and the search, drawn back into their forms. */
  readonly query: RidersQuery;
  readonly shown:
    | {
        readonly kind: 'page';
        /** Unix seconds. */
        readonly readAt: number;
        readonly riders: readonly ListedRider[];
        readonly total: number;
        readonly next: string | null;
      }
    /** The account the page went on from is there no more. */
    | { readonly kind: 'gone' }
    | { readonly kind: 'unreadable' };
}

export const RIDERS_INTRO_TEXT =
  'Everybody with an account on this server. Opening this page is logged.';
export const RIDERS_SEARCH_LABEL = 'Name or account id';
export const RIDERS_SEARCH_HINT =
  'Part of a name is enough. An account id must be whole. Accented letters must match exactly.';
export const NO_RIDERS_TEXT = 'Nobody has an account here yet.';
export const NO_RIDER_MATCHES_TEXT = 'No rider matches.';
export const RIDERS_UNREADABLE_TEXT =
  'The riders could not be read. Nothing was changed. Try again.';
export const RIDERS_MOVED_TEXT =
  'The list has changed since you opened it. Start again from the first page.';

const STATE_TEXT: Readonly<Record<RiderState, string>> = {
  waiting: 'Waiting for approval',
  active: 'Active',
  suspended: 'Suspended',
  refused: 'Refused',
};
const SORT_TEXT: Readonly<Record<RidersQuery['sort'], string>> = {
  newest: 'Newest first',
  name: 'By name',
};
const JOINED_TEXT = {
  invitation: 'By invitation',
  approval: 'By approval',
  open: 'Open sign-up',
} as const;
const NOT_KEPT = 'Not kept';
const NOT_KEPT_HERE = 'Not kept here';

const COLUMNS = [
  'Name and account id',
  'State',
  'Made on',
  'How it joined',
  'Last signed in',
  'Working devices',
  'Open reports',
  '18 or over',
] as const;

/** Characters that draw nothing, or that change the direction the text around them is read in. */
const NOT_SEEN = /[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Cn}\p{Zl}\p{Zp}]/u;

/**
 * A text a rider wrote: escaped, kept from turning the text around it, and
 * with each character that cannot be seen drawn as its number, so that a name
 * cannot pass for another one.
 */
export function riderText(text: string): string {
  const drawn = Array.from(text, (character) =>
    NOT_SEEN.test(character)
      ? `<code>U+${(character.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0')}</code>`
      : escapeHtml(character),
  ).join('');
  return `<bdi>${drawn}</bdi>`;
}

export const inSeconds = (at: number): string => new Date(at * 1000).toISOString();

/** The day, and the time under it: both in sight, so nobody needs a pointer for either. */
function madeOn(at: number): string {
  const iso = inSeconds(at);
  return `<time datetime="${iso}">${iso.slice(0, 10)} <small>${iso.slice(11, 16)} ${ADMIN_TIME_ZONE}</small></time>`;
}

/** The facts the list and a rider's own page both say, each with its label, but the name and the id. */
export const riderFacts = (
  rider: ListedRider,
  used: readonly [string, string] = ['Last signed in', NOT_KEPT_HERE],
): readonly (readonly [string, string])[] => [
  ['State', STATE_TEXT[rider.state]],
  ['Made on', madeOn(rider.createdAt)],
  ['How it joined', rider.joinedBy === null ? NOT_KEPT : JOINED_TEXT[rider.joinedBy]],
  used,
  ['Working devices', String(rider.devices)],
  ['Open reports', String(rider.openReports)],
  ['18 or over', rider.adultConfirmed ? 'Confirmed' : 'Not confirmed'],
];

/**
 * A table whose rows are blocks where the screen is narrow, with lines the
 * stylesheet labels by `data-label`. The roles are written out because a
 * browser drops the ones a table has by itself once the stylesheet draws it as
 * blocks. The caption is for a screen reader: a heading says it to the eye.
 * Every cell is markup the caller escaped.
 */
export const blockTable = (
  id: string,
  caption: string,
  heads: readonly string[],
  rows: readonly { readonly head: string; readonly cells: readonly string[] }[],
  kind = '',
): string =>
  `<div class="scroll" role="region" aria-labelledby="${id}" tabindex="0">
<table class="blocks${kind}" role="table">
<caption id="${id}" class="unseen">${caption}</caption>
<thead role="rowgroup"><tr role="row">${heads.map((head) => `<th scope="col" role="columnheader">${head}</th>`).join('')}</tr></thead>
<tbody role="rowgroup">
${rows
  .map(
    ({ head, cells }) =>
      `<tr role="row"><th scope="row" role="rowheader">${head}</th>${cells.map((cell, index) => `<td role="cell" data-label="${heads[index + 1] ?? ''}">${cell}</td>`).join('')}</tr>`,
  )
  .join('\n')}
</tbody>
</table>
</div>
`;

const table = (riders: readonly ListedRider[]): string =>
  blockTable(
    'riders-caption',
    'Riders',
    COLUMNS,
    riders.map((rider) => ({
      head: `<a href="/admin/riders/${encodeURIComponent(rider.id)}">${riderText(rider.displayName)}</a> <code>${escapeHtml(rider.id)}</code>`,
      cells: riderFacts(rider).map(([, value]) => value),
    })),
    ' riders',
  );

const option = (value: string, label: string, chosen: boolean): string =>
  `<option value="${value}"${chosen ? ' selected' : ''}>${escapeHtml(label)}</option>`;

const choices = (query: RidersQuery): string => `<div><label for="riders-state">Show</label>
<select id="riders-state" name="state">
${option('', 'Every rider', query.state === null)}
${Object.entries(STATE_TEXT)
  .map(([state, label]) => option(state, label, query.state === state))
  .join('\n')}
</select></div>
<div><label for="riders-sort">Order</label>
<select id="riders-sort" name="sort">
${Object.entries(SORT_TEXT)
  .map(([sort, label]) => option(sort, label, query.sort === sort))
  .join('\n')}
</select></div>
`;

const hidden = (name: string, value: string): string =>
  `<input type="hidden" name="${name}" value="${escapeHtml(value)}">\n`;

/** The next page: a link, or for a search a form, because its words may not be in an address. */
function nextPage(view: RidersView, next: string): string {
  const { state, sort, search } = view.query;
  if (search !== null) {
    return `<form method="post" action="/admin/riders/search" autocomplete="off" aria-label="Next riders">
${hidden('csrf', view.csrf)}${hidden('words', search)}${hidden('state', state ?? '')}${hidden('sort', sort)}${hidden('after', next)}<button type="submit" class="secondary">Next riders</button>
</form>`;
  }
  const query = new URLSearchParams({
    ...(state === null ? {} : { state }),
    sort,
    after: next,
  }).toString();
  return `<p class="pager"><a href="/admin/riders?${escapeHtml(query)}">Next riders</a></p>`;
}

function list(view: RidersView): string {
  const { shown, query } = view;
  const first = '<p><a href="/admin/riders">First page</a></p>';
  if (shown.kind === 'unreadable') return `<p class="problem">${RIDERS_UNREADABLE_TEXT}</p>`;
  if (shown.kind === 'gone') return `<p class="problem">${RIDERS_MOVED_TEXT}</p>\n${first}`;
  const read = `<span class="hint">Read ${readableMoment(inSeconds(shown.readAt))}.</span>`;
  const narrowed = query.search !== null || query.state !== null;
  if (shown.total === 0) {
    return `<p class="count">${narrowed ? NO_RIDER_MATCHES_TEXT : NO_RIDERS_TEXT} ${read}</p>`;
  }
  const count = shown.total === 1 ? '1 rider' : `${String(shown.total)} riders`;
  const parts = [
    `<p class="count">${count}${narrowed ? (shown.total === 1 ? ' matches' : ' match') : ''}. ${String(shown.riders.length)} on this page. ${read}</p>`,
    shown.riders.length === 0 ? '<p>There are no more riders.</p>' : table(shown.riders),
    ...(shown.next === null ? [] : [nextPage(view, shown.next)]),
    ...(query.after === null || query.search !== null ? [] : [first]),
  ];
  return parts.join('\n');
}

export function ridersBody(view: RidersView): string {
  const { query, csrf } = view;
  return `<p>${RIDERS_INTRO_TEXT}</p>
${card(`<form method="post" action="/admin/riders/search" class="band" autocomplete="off" aria-label="Find riders">
${hidden('csrf', csrf)}<div class="wide"><label for="riders-words">${RIDERS_SEARCH_LABEL}</label>
<input type="text" id="riders-words" name="words" value="${escapeHtml(query.search ?? '')}" maxlength="${String(MAXIMUM_SEARCH_LENGTH)}" autocomplete="off" autocapitalize="off" spellcheck="false" aria-describedby="riders-words-hint"></div>
${choices(query)}<button type="submit" class="primary">Show riders</button>
<p class="hint" id="riders-words-hint">${RIDERS_SEARCH_HINT}</p>
</form>`)}${card(list(view))}`;
}
