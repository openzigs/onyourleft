// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **One rider's page** (#5119, ADR 0130 D-7, ADR 0132): everything the store's
 * `one-rider.ts` reads of one account, in groups with a heading each.
 *
 * ⚠️ The title of the page is "One rider", whoever they are: a title is in the
 * browser's history and in the taskbar. The name is in the page alone.
 *
 * ⚠️ Everything anybody typed is drawn by {@link riderText}, line by line
 * where it can have lines, and a text that is somebody's own words says whose.
 *
 * ⚠️ An email address is drawn only in the answer to a press of *Show*.
 */

import { bytesText } from '@onyourleft/operate-text';

import { escapeHtml } from '../html.ts';
import {
  EMAILS_AN_HOUR,
  type NamedAccount,
  type RiderList,
  type RiderRecord,
  type Rows,
  type ShownAddress,
} from '../store/one-rider.ts';
import type { LoggedActionKind } from '../store/sql-store.ts';
import { ATHLETE_ID } from '../moderation/moderation.ts';
import { card, logCells, readableMoment, stepUpForm } from './pages.ts';
import type { ConsentsInForce } from './rider-routes.ts';
import { blockTable, inSeconds, riderFacts, riderText } from './rider-pages.ts';

export interface RiderView {
  /** The session's token, for the form of *Show*. */
  readonly csrf: string;
  /** Unix seconds. */
  readonly readAt: number;
  readonly record: RiderRecord;
  readonly inForce: ConsentsInForce;
  /** The addresses, in the answer to *Show* alone. */
  readonly addresses: readonly ShownAddress[] | null;
  /** The list that goes on from an older row, if one does. */
  readonly older: RiderList | null;
  /** When the page closes by itself, in seconds from now, and where to. */
  readonly closing: {
    readonly closes: number;
    /** When it says so, and when an address on it is hidden. */
    readonly warns: number;
    readonly hides: number;
    readonly closed: string;
    /** The page again, for one press; `null` when the sign-in ends too soon for that to help. */
    readonly stay: string | null;
  };
}

export const RIDER_HEADING = 'One rider';
const RIDER_LOGGED_TEXT = 'Opening this page is logged, with this account’s id.';
const CLOSES_SOON_TEXT = 'This page closes in less than 2 minutes';
export const RIDER_CLOSED_HEADING = 'One rider’s page was closed';
const RIDER_CLOSED_TEXT =
  'A page about a rider closes by itself after a while, so that it is not left on the screen. Nothing was changed.';
export const EMAIL_HIDDEN_TEXT = 'asks for your passkey, and each address shown is logged.';
export const EMAIL_SHOWN_TEXT = 'Shown this once, and hidden again after 2 minutes.';
export const EMAIL_HIDDEN_AGAIN_TEXT = 'Hidden again, because 2 minutes are over.';
export const EMAIL_LIMIT_TEXT = `No more than ${String(EMAILS_AN_HOUR)} email addresses are shown in an hour. Try again later.`;
export const EMAIL_MANY_TEXT = `This account has more than ${String(EMAILS_AN_HOUR)} email addresses. No more than ${String(EMAILS_AN_HOUR)} are shown in an hour, so they cannot be shown here.`;
export const ROOM_REPORT_TEXT =
  'The room reported this itself: a riding figure looked implausible.';
export const NO_DELETION_TEXT =
  'An account cannot be deleted here. A rider deletes it in the app, or writes to you.';
const NO_CONSENT_TEXT = 'None in force';
const NOT_KEPT = 'Not kept';
const NOT_KEPT_HERE = 'Not kept here';

/** The moderation log's actions, in the app's words (`ModerationView.tsx` §`ACTION_LABEL`). */
const MODERATION_TEXT: Readonly<Record<Exclude<LoggedActionKind, `refused_${string}`>, string>> = {
  approve_registration: 'Approved an account',
  refuse_registration: 'Refused an account',
  suspend: 'Suspended an account',
  unsuspend: 'Lifted a suspension',
  hide_display_name: 'Hid a display name',
  hide_item: 'Hid an item',
  dismiss_report: 'Dismissed a report',
  dismiss_own_report: 'Dismissed a report about themselves, as the only moderator',
  remove_from_room: 'Removed a rider from a room',
  host_remove_from_room: 'A room’s host removed a rider from it',
  activate_moderator_key: 'A moderator’s key activated its own account',
  mint_invite: 'Made an invitation',
  uphold_appeal: 'Upheld a decision on appeal',
  reverse_appeal: 'Reversed a decision on appeal',
  rotate_voice: 'Replaced a room’s Discord voice channel',
};

/** A moderation action in words; one this build does not know, by its own name. */
export function moderationText(action: string): string {
  const refused = /^refused_(.+)$/.exec(action)?.[1];
  const name = refused ?? action;
  const words = Object.hasOwn(MODERATION_TEXT, name)
    ? MODERATION_TEXT[name as keyof typeof MODERATION_TEXT]
    : name;
  return refused === undefined
    ? words
    : `Refused, and changed nothing: ${words.charAt(0).toLowerCase()}${words.slice(1)}`;
}

const moment = (at: number): string => readableMoment(inSeconds(at));

/** What somebody typed, with their lines kept. */
const words = (text: string): string =>
  text
    .split(/\r\n|\n/)
    .map(riderText)
    .join('<br>');

/** Whose the reason of a moderation entry is: two actions have the server's own sentence, and one a host's. */
function whose(action: string): string {
  const name = action.replace(/^refused_/, '');
  if (name === 'rotate_voice' || name === 'activate_moderator_key') return 'The server’s words';
  return name === 'host_remove_from_room' ? 'The host’s words' : 'The moderator’s words';
}

/** Somebody's own words, and whose they are. */
const quoted = (by: string, text: string): string =>
  `<p class="whose">${by}</p>\n<blockquote>${words(text)}</blockquote>`;

/** The account's name and its whole id, which a name cannot pass for. */
const account = ({ id, displayName }: NamedAccount): string =>
  `${displayName === null ? 'An account that is no longer here' : riderText(displayName)} <code>${escapeHtml(id)}</code>`;

/** `<dl>` lines: each value is markup the caller escaped. */
const lines = (rows: readonly (readonly [string, string])[]): string =>
  `<dl class="compact">${rows.map(([label, value]) => `<div><dt>${label}</dt><dd>${value}</dd></div>`).join('')}</dl>`;

const facts = (rows: readonly (readonly [string, string])[]): string =>
  `<dl class="facts">${rows.map(([label, value]) => `<div><dt>${label}</dt><dd>${value}</dd></div>`).join('')}</dl>`;

const pathOf = (id: string): string => `/admin/riders/${encodeURIComponent(id)}`;

/** How many there are, the rows, and the way to the older ones; or that there are none. */
function part<Row>(
  view: RiderView,
  list: RiderList,
  found: Rows<Row>,
  none: string,
  draw: (rows: readonly Row[]) => string,
): string {
  const isOlder = view.older === list;
  const newest = isOlder ? [`<a href="${pathOf(view.record.rider.id)}#${list}">Newest</a>`] : [];
  if (found.total === 0) return `<p>${none}</p>`;
  const links = [
    ...(found.older === null
      ? []
      : [
          `<a href="${escapeHtml(`${pathOf(view.record.rider.id)}?${new URLSearchParams({ list, before: String(found.older) }).toString()}#${list}`)}">Older</a>`,
        ]),
    ...newest,
  ];
  const count =
    found.rows.length === found.total
      ? `${String(found.total)} in all.`
      : `${String(found.total)} in all, ${String(found.rows.length)} on this page.`;
  return [
    `<p class="count">${count}</p>`,
    found.rows.length === 0 ? '<p>There are no older ones.</p>' : draw(found.rows),
    ...(links.length === 0 ? [] : [`<p class="pager">${links.join(' · ')}</p>`]),
  ].join('\n');
}

const items = (rows: readonly string[]): string =>
  `<ul class="items">\n${rows.map((row) => `<li class="item">${row}</li>`).join('\n')}\n</ul>`;

function emailPart(view: RiderView): string {
  const { record, addresses, csrf } = view;
  const { confirmed, waiting } = record.email;
  if (addresses !== null) {
    const shown =
      addresses.length === 0
        ? '<p>None</p>'
        : `<ul class="shown">${addresses
            .map(
              ({ address, confirmed: is }) =>
                `<li>${riderText(address)} (${is ? 'confirmed' : 'not confirmed'})</li>`,
            )
            .join('')}</ul>`;
    return `<div data-hides="${String(view.closing.hides)}">${shown}
<p><a href="${pathOf(record.rider.id)}">Hide</a></p></div>
<p class="notice" role="status" tabindex="-1" data-hidden-text="${EMAIL_HIDDEN_AGAIN_TEXT}">${EMAIL_SHOWN_TEXT}</p>`;
  }
  if (confirmed + waiting === 0) return '<p>None</p>';
  const states = [
    ...(confirmed === 0 ? [] : [`${String(confirmed)} confirmed`]),
    ...(waiting === 0 ? [] : [`${String(waiting)} not confirmed`]),
  ].join(', ');
  if (confirmed + waiting > EMAILS_AN_HOUR) {
    return `<p>Hidden: ${states}.</p>\n<p>${EMAIL_MANY_TEXT}</p>`;
  }
  return `<p>Hidden: ${states}.</p>
<p><em>Show</em> ${EMAIL_HIDDEN_TEXT}</p>
${stepUpForm(
  // The answer opens at the address, not at the top of the page.
  `${pathOf(record.rider.id)}/email#email`,
  'rider_email',
  csrf,
  'Show the email address',
  `<input type="hidden" name="athleteId" value="${escapeHtml(record.rider.id)}">\n`,
  'Show',
)}`;
}

const devicesPart = (view: RiderView): string =>
  part(view, 'devices', view.record.devices, 'No device has been added.', (rows) =>
    blockTable(
      'devices-caption',
      'Devices',
      ['Device key', 'Kind', 'Added', 'Last used', 'Revoked'],
      rows.map(({ publicKey, addedAt, lastUsedAt, revokedAt }) => ({
        head: `<code>${escapeHtml(publicKey.slice(0, 8))}</code>`,
        cells: [
          NOT_KEPT_HERE,
          moment(addedAt),
          lastUsedAt === null ? NOT_KEPT : moment(lastUsedAt),
          revokedAt === null ? 'No, it works' : moment(revokedAt),
        ],
      })),
    ),
  );

function consentsPart(view: RiderView): string {
  const { health, earlierHealth, writeUpsAt, tacticsAt } = view.record.consents;
  const version = (each: string | null): string =>
    each === null ? 'version not kept' : `version ${riderText(each)}`;
  /** A consent that names what it is for, and never what it names. */
  const naming = (at: number | null, inForce: boolean, what: string): string =>
    at === null
      ? NO_CONSENT_TEXT
      : inForce
        ? `Given ${moment(at)}`
        : `${NO_CONSENT_TEXT}. One was given ${moment(at)}, for ${what} that is not in use now.`;
  return `${facts([
    [
      'Health data',
      health === null ? NO_CONSENT_TEXT : `Given ${moment(health.at)}, ${version(health.version)}`,
    ],
    ['AI write-ups', naming(writeUpsAt, view.inForce.writeUps, 'a key or service')],
    ['A model choosing bot tactics', naming(tacticsAt, view.inForce.tactics, 'a model')],
  ])}${
    earlierHealth.total === 0
      ? ''
      : `
<h3 id="consents">Earlier health data consents</h3>
${part(
  view,
  'consents',
  earlierHealth,
  '',
  (rows) =>
    `<ul>${rows
      .map(
        ({ at, version: which, replacedAt }) =>
          `<li>Given ${moment(at)}, ${version(which)}, replaced ${moment(replacedAt)}</li>`,
      )
      .join('')}</ul>`,
)}`
  }`;
}

const actionsPart = (view: RiderView): string =>
  part(view, 'actions', view.record.actions, 'No action has been taken.', (rows) =>
    items(
      rows.map(({ id, at, action, by, reason, reportId, roomId }) =>
        [
          `<h4>${riderText(moderationText(action))}</h4>`,
          lines([
            ['When', moment(at)],
            ['Moderation log entry', String(id)],
            ['By', account(by)],
            ...(reportId === null ? [] : [['Report', String(reportId)] as const]),
            ...(roomId === null ? [] : [['Room', `<code>${escapeHtml(roomId)}</code>`] as const]),
          ]),
          quoted(whose(action), reason),
        ].join('\n'),
      ),
    ),
  );

const reportsPart = (view: RiderView): string =>
  part(view, 'reports', view.record.reports, 'Nobody has reported this rider.', (rows) =>
    items(
      rows.map(({ id, at, by, roomId, closed }) =>
        [
          `<h4>Report ${String(id)}</h4>`,
          lines([
            ['Made', moment(at)],
            ['By', by === null ? 'The room itself' : account(by)],
            ...(roomId === null ? [] : [['Room', `<code>${escapeHtml(roomId)}</code>`] as const]),
            ['State', closed === null ? 'Open' : `Closed ${moment(closed.at)}`],
            ...(closed === null || closed.by === null
              ? []
              : [['Closed by', account(closed.by)] as const]),
            ...(closed === null || closed.outcome === null
              ? []
              : [['Decision', riderText(moderationText(closed.outcome))] as const]),
          ]),
          by === null ? `<p>${ROOM_REPORT_TEXT}</p>` : quoted('The reporter’s words', by.words),
        ].join('\n'),
      ),
    ),
  );

const appealsPart = (view: RiderView): string =>
  part(view, 'appeals', view.record.appeals, 'This rider has not appealed.', (rows) =>
    items(
      rows.map(({ id, at, about, grounds, decided }) =>
        [
          `<h4>Appeal ${String(id)}</h4>`,
          lines([
            ['Made', moment(at)],
            ['Against moderation log entry', String(about)],
            ['State', decided === null ? 'Open' : `Decided ${moment(decided.at)}`],
            ...(decided === null || decided.outcome === null
              ? []
              : [
                  [
                    'Decision',
                    decided.outcome === 'upheld'
                      ? 'The first decision stands'
                      : decided.outcome === 'reversed'
                        ? 'The first decision was reversed'
                        : riderText(decided.outcome),
                  ] as const,
                ]),
            ...(decided?.sameModerator === true
              ? [['Decided by', 'The moderator who took the first decision'] as const]
              : []),
          ]),
          quoted('The rider’s words', grounds),
          ...(decided === null || decided.answer === null
            ? []
            : [quoted('The moderator’s words', decided.answer)]),
        ].join('\n'),
      ),
    ),
  );

const logPart = (view: RiderView): string =>
  part(view, 'log', view.record.log, 'Nothing has been logged.', (rows) =>
    blockTable(
      'log-caption',
      'Operator log entries about this rider, newest first',
      ['Action', 'When', 'Source', 'Outcome', 'Detail'],
      rows.map((entry) => {
        const [when, action, source, outcome, detail] = logCells({
          ...entry,
          at: inSeconds(entry.at),
        }) ?? ['', 'Not shown', '', '', ''];
        return { head: action, cells: [when, source, outcome, detail === '' ? 'None' : detail] };
      }),
    ),
  );

/** The bytes, and beside a large number of them the size as somebody says it. */
function storage(bytes: number): string {
  const whole = `${bytes.toLocaleString('en-GB')} bytes`;
  return bytes < 1_000 ? whole : `${whole} (${escapeHtml(bytesText(bytes))})`;
}

/** When the page closes, said before it is read. */
function closesText({ closes, stay }: RiderView['closing']): string {
  const minutes = Math.floor(closes / 60);
  const after =
    minutes < 1
      ? 'in less than a minute'
      : minutes === 1
        ? 'after 1 minute'
        : `after ${String(minutes)} minutes`;
  return `This page closes by itself ${after}${stay === null ? ', because your sign-in ends' : ''}.`;
}

/**
 * What the script shows when the page is about to close, wherever the reader is on it, and says
 * to a screen reader. With the script blocked the sentence above it is what says so.
 */
const closingNote = ({ closes, warns, closed, stay }: RiderView['closing']): string =>
  `<div class="closing" role="status" data-closes="${String(closes)}" data-warns="${String(warns)}" data-closed="${escapeHtml(closed)}"><p class="warning" hidden>${
    stay === null
      ? `${CLOSES_SOON_TEXT}, because your sign-in ends. To go on, sign out and sign in again.`
      : `${CLOSES_SOON_TEXT}. <a href="${escapeHtml(stay)}">Stay on this page</a> You may be asked for your passkey.`
  }</p></div>
`;

/** The page one rider's page closes to. */
export const riderClosedBody = (id: string): string => `<p>${RIDER_CLOSED_TEXT}</p>
${ATHLETE_ID.test(id) ? `<p><a class="action" href="${pathOf(id)}">Open that rider’s page again</a></p>\n` : ''}<p><a href="/admin/riders">Go to Riders</a></p>
`;

export function riderBody(view: RiderView): string {
  const { record } = view;
  const { rider, storedBytes } = record;
  return `${closingNote(view.closing)}<p>${RIDER_LOGGED_TEXT} ${closesText(view.closing)}</p>
<p><a href="/admin/riders">Back to Riders</a></p>
${card(`<h2>${riderText(rider.displayName)}</h2>
<p class="count"><span class="hint">Read ${moment(view.readAt)}.</span></p>
${facts([
  ['Account id', `<code>${escapeHtml(rider.id)}</code>`],
  ['Username', rider.username === null ? 'None' : riderText(rider.username)],
  ...riderFacts(rider, [
    'A device last used',
    rider.lastUsedAt === null ? NOT_KEPT : moment(rider.lastUsedAt),
  ]),
])}`)}${card(`<h2 id="email">Email</h2>
${emailPart(view)}`)}${card(`<h2 id="devices">Devices</h2>
${devicesPart(view)}`)}${card(`<h2>Sign-ins</h2>
<p>${NOT_KEPT_HERE}</p>`)}${card(`<h2>Consents</h2>
${consentsPart(view)}`)}${card(`<h2>Storage used</h2>
<p>${storage(storedBytes)}</p>`)}${card(`<h2>Moderation history</h2>
<h3 id="actions">Actions, from the moderation log</h3>
${actionsPart(view)}
<h3 id="reports">Reports about this rider</h3>
${reportsPart(view)}
<h3 id="appeals">Appeals by this rider</h3>
${appealsPart(view)}`)}${card(`<h2 id="log">What an admin has done, from the operator log</h2>
<p>Each time an admin opened this page or showed an email address is here too.</p>
${logPart(view)}`)}<p class="hint">${NO_DELETION_TEXT}</p>
`;
}
