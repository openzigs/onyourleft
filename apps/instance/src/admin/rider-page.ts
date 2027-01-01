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
import { SETUP_INVITE_REASON } from '../setup/setup-routes.ts';
import type { Excerpt } from '../store/rider-admin.ts';
import type { LoggedActionKind } from '../store/sql-store.ts';
import { ATHLETE_ID } from '../moderation/moderation.ts';
import { card, logCells, outcomeHtml, readableMoment, stepUpForm } from './pages.ts';
import {
  endSessionsForm,
  canSuspend,
  lastDeviceText,
  OWN_ACCOUNT_TEXT,
  revokeForm,
  suspensionPart,
} from './rider-changes.ts';
import {
  closesText,
  closingNote,
  RIDER_LOGGED_TEXT,
  riderPath,
  type Closing,
} from './rider-closing.ts';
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
  readonly closing: Closing;
  /** Whose account it is: the owner's own and a moderator's are not suspended here. */
  readonly who: 'own' | 'moderator' | 'rider';
  /** What came of a change made from the page, in the answer to its form alone. */
  readonly notice: { readonly ok: boolean; readonly text: string } | null;
}

export const RIDER_HEADING = 'One rider';
export const RIDER_CLOSED_HEADING = 'One rider’s page was closed';
const RIDER_CLOSED_TEXT =
  'A page about a rider closes by itself after a while, so that it is not left on the screen. Nothing was changed. Your passkey is needed before a page shows information about riders again.';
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

/** The moderation log's actions, each once: a refused one is its action's, with `refused_` before it. */
export const MODERATION_ACTIONS: readonly string[] = Object.keys(MODERATION_TEXT);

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

/**
 * Whose the reason of a moderation entry is. The server writes three itself
 * (ADR 0130 D-7): two by their action, and the setup page's invitation by its
 * sentence in an entry of the owner's, because a moderator gives the reason
 * of one made in the app.
 */
export function whose(action: string, reason: string, byOwner: boolean): string {
  const name = action.replace(/^refused_/, '');
  const isServers =
    name === 'rotate_voice' ||
    name === 'activate_moderator_key' ||
    (byOwner && action === 'mint_invite' && reason === SETUP_INVITE_REASON);
  if (isServers) return 'The server’s words';
  return name === 'host_remove_from_room' ? 'The host’s words' : 'The moderator’s words';
}

/** Under a text that is longer than an admin page reads (`store/rider-admin.ts` §`TEXT_SHOWN`). */
export const TEXT_CUT_TEXT = 'Only the start of this text is shown.';

/** Somebody's own words, and whose they are; and whether there are more. */
export const quoted = (by: string, { text, cut }: Excerpt): string =>
  `<p class="whose">${by}</p>\n<blockquote>${words(text)}</blockquote>${cut ? `\n<p class="hint">${TEXT_CUT_TEXT}</p>` : ''}`;

/** The account's name and its whole id, which a name cannot pass for. */
export const account = ({ id, displayName }: NamedAccount): string =>
  `${displayName === null ? 'An account that is no longer here' : riderText(displayName)} <code>${escapeHtml(id)}</code>`;

/** `<dl>` lines: each value is markup the caller escaped. */
const lines = (rows: readonly (readonly [string, string])[]): string =>
  `<dl class="compact">${rows.map(([label, value]) => `<div><dt>${label}</dt><dd>${value}</dd></div>`).join('')}</dl>`;

const facts = (rows: readonly (readonly [string, string])[]): string =>
  `<dl class="facts">${rows.map(([label, value]) => `<div><dt>${label}</dt><dd>${value}</dd></div>`).join('')}</dl>`;

/** How many there are, the rows, and the way to the older ones; or that there are none. */
function part<Row>(
  view: RiderView,
  list: RiderList,
  found: Rows<Row>,
  none: string,
  draw: (rows: readonly Row[]) => string,
): string {
  const isOlder = view.older === list;
  const newest = isOlder ? [`<a href="${riderPath(view.record.rider.id)}#${list}">Newest</a>`] : [];
  if (found.total === 0) return `<p>${none}</p>`;
  const links = [
    ...(found.older === null
      ? []
      : [
          `<a href="${escapeHtml(`${riderPath(view.record.rider.id)}?${new URLSearchParams({ list, before: String(found.older) }).toString()}#${list}`)}">Older</a>`,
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
    if (addresses.length === 0) return '<p>None</p>';
    const shown = `<ul class="shown">${addresses
      .map(
        ({ address, confirmed: is }) =>
          `<li>${riderText(address)} (${is ? 'confirmed' : 'not confirmed'})</li>`,
      )
      .join('')}</ul>`;
    return `<div data-hides="${String(view.closing.hides)}">${shown}
<p class="reach"><a href="${riderPath(record.rider.id)}">Hide</a></p></div>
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
  `${riderPath(record.rider.id)}/email#email`,
  'rider_email',
  csrf,
  'Show the email address',
  `<input type="hidden" name="athleteId" value="${escapeHtml(record.rider.id)}">\n`,
  'Show',
)}`;
}

/**
 * The devices, and beside each that works what revokes it; above them, what signs them all out.
 * The owner's own account is changed in the app (ADR 0132 D-6), and a last working device nowhere.
 */
function devicesPart(view: RiderView): string {
  const { rider, devices } = view.record;
  const own = view.who === 'own';
  const revoke = (publicKey: string, row: number): string =>
    rider.devices > 1
      ? revokeForm(rider.id, view.csrf, publicKey, row)
      : `<p>${lastDeviceText(canSuspend({ state: rider.state, who: view.who }))}</p>`;
  const top = own
    ? `<p>${OWN_ACCOUNT_TEXT}</p>\n`
    : rider.devices === 0
      ? ''
      : `${endSessionsForm(rider.id, view.csrf)}\n`;
  return `${top}${part(view, 'devices', devices, 'No device has been added.', (rows) =>
    blockTable(
      'devices-caption',
      'Devices',
      ['Device key', 'Kind', 'Added', 'Last signed in', 'Revoked'],
      rows.map(({ publicKey, addedAt, revokedAt }, row) => ({
        head: `<code>${escapeHtml(publicKey.slice(0, 8))}</code>`,
        cells: [
          NOT_KEPT_HERE,
          moment(addedAt),
          NOT_KEPT_HERE,
          revokedAt !== null
            ? moment(revokedAt)
            : `No, it works${own ? '' : `\n${revoke(publicKey, row)}`}`,
        ],
      })),
    ),
  )}`;
}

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
          // An invitation is about nobody, so none is on a rider's page.
          quoted(whose(action, reason.text, false), reason),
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
          ...(closed === null && view.who === 'rider' && view.record.rider.state !== 'suspended'
            ? [
                `<p class="reach"><a href="${riderPath(view.record.rider.id)}/suspend?report=${String(id)}">Suspend this account for report ${String(id)}</a></p>`,
              ]
            : []),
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

/** The page one rider's page closes to. */
export const riderClosedBody = (id: string): string => `<p>${RIDER_CLOSED_TEXT}</p>
${ATHLETE_ID.test(id) ? `<p><a class="action" href="${riderPath(id)}">Open that rider’s page again</a></p>\n` : ''}<p><a href="/admin/riders">Go to Riders</a></p>
`;

export function riderBody(view: RiderView): string {
  const { record } = view;
  const { rider, storedBytes } = record;
  const { notice } = view;
  return `${notice === null ? '' : outcomeHtml(notice.ok, notice.text)}${closingNote(view.closing)}<p>${RIDER_LOGGED_TEXT} ${closesText(view.closing)}</p>
<p class="reach"><a href="/admin/riders">Back to Riders</a></p>
${card(`<h2>${riderText(rider.displayName)}</h2>
<p class="count"><span class="hint">Read ${moment(view.readAt)}.</span></p>
${facts([
  ['Account id', `<code>${escapeHtml(rider.id)}</code>`],
  ['Username', rider.username === null ? 'None' : riderText(rider.username)],
  ...riderFacts(rider),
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
${logPart(view)}`)}${card(`<h2 id="suspension">Suspension</h2>
${suspensionPart(rider.id, rider.state === 'suspended', view.who)}`)}<p class="hint">${NO_DELETION_TEXT}</p>
`;
}
