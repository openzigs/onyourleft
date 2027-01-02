// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **The Audit log page's body** (#5123, ADR 0130 D-7): the operator log and
 * the moderation log as one list, with its filters and its search.
 *
 * ⚠️ It has no form that changes or deletes an entry: its one form asks for
 * entries. What is searched for is in the form and never in an address, and
 * the title is the page's name alone.
 *
 * ⚠️ Everything anybody typed is drawn by `rider-pages.ts` §`riderText`, and a
 * reason says whose words it is. An operator log entry that is not in the
 * log's own closed words is not drawn (`pages.ts` §`logCells`).
 */

import { escapeHtml } from '../html.ts';
import type { AuditActor, AuditEntry, AuditLog, AuditPage } from '../store/audit.ts';
import { OPERATOR_ACTIONS } from '../store/sql-store.ts';
import {
  ACTION_LABEL,
  ADMIN_TIME_ZONE,
  card,
  LOG_ENTRY_NOT_SHOWN_TEXT,
  logCells,
  readableMoment,
} from './pages.ts';
import { auditPath, placeText, type AuditAsked } from './audit-query.ts';
import { account, MODERATION_ACTIONS, moderationText, quoted, whose } from './rider-page.ts';
import { riderPath } from './rider-closing.ts';
import { blockTable, inSeconds, riderText } from './rider-pages.ts';
import { MAXIMUM_SEARCH_LENGTH } from './rider-routes.ts';

export interface AuditView {
  /** The session's token, for the page's form. */
  readonly csrf: string;
  /** The owner's account, which the page calls *You*. */
  readonly owner: string;
  /** What was asked, drawn back into the form. */
  readonly asked: AuditAsked;
  readonly shown:
    | ({ readonly kind: 'page'; /** Unix seconds. */ readonly readAt: number } & AuditPage)
    /** Nothing was read or written. */
    | { readonly kind: 'unreadable' }
    /** Read, with its entry written, and then not drawn. */
    | { readonly kind: 'not-shown' };
}

export const AUDIT_HEADING = 'Audit log';
export const AUDIT_INTRO_TEXT =
  'The operator log and the moderation log together, newest first. No entry can be changed or deleted here. Opening this page is logged once for each sign-in.';
export const AUDIT_SEARCH_LABEL = 'Words or account id';
export const AUDIT_SEARCH_HINT =
  'Finds words in an action, a detail or a moderator’s reason. An account id must be whole. To search by a rider’s name, find their account id on Riders first. Accented letters must match exactly.';
export const AUDIT_ACTOR_HINT =
  'No account is the server itself, a command run on it, or a count of refused sign-ins.';
export const AUDIT_DATES_HINT = 'Dates are in UTC.';
export const NO_ENTRIES_TEXT = 'Nothing has been logged yet.';
export const NO_ENTRY_MATCHES_TEXT = 'No entry matches.';
export const NO_OLDER_ENTRIES_TEXT = 'There are no older entries.';
export const AUDIT_UNREADABLE_TEXT = 'The logs could not be read. Nothing was changed. Try again.';
export const AUDIT_NOT_SHOWN_TEXT = 'The logs could not be shown. Try again.';

const LOG_TEXT: Readonly<Record<AuditLog, string>> = {
  operator: 'Operator log',
  moderation: 'Moderation log',
};
const YOU = 'You, the owner';
const ACTOR_TEXT: Readonly<Record<AuditActor, string>> = {
  owner: YOU,
  others: 'Another account',
  nobody: 'No account',
};
const OUTCOME_TEXT: Readonly<Record<string, string>> = {
  done: 'Done',
  refused: 'Refused',
  failed: 'Failed',
};
const COLUMNS = ['Action', 'When', 'Log', 'Who', 'Outcome', 'About', 'Detail'] as const;

const option = (value: string, label: string, chosen: string | null): string =>
  `<option value="${escapeHtml(value)}"${value === (chosen ?? '') ? ' selected' : ''}>${escapeHtml(label)}</option>`;

const choice = (
  name: 'log' | 'who' | 'action' | 'outcome',
  label: string,
  every: string,
  asked: AuditAsked,
  options: string,
  hint = '',
): string => `<div><label for="audit-${name}">${label}</label>
<select id="audit-${name}" name="${name}"${hint === '' ? '' : ` aria-describedby="${hint}"`}>
${option('', every, asked[name])}
${options}
</select></div>
`;

const options = (words: Readonly<Record<string, string>>, chosen: string | null): string =>
  Object.entries(words)
    .map(([value, label]) => option(value, label, chosen))
    .join('\n');

/** One log's actions, by their words in order, under the log's name. */
const actionsOf = (log: AuditLog, chosen: string | null): string => {
  const named: readonly (readonly [string, string])[] =
    log === 'operator'
      ? OPERATOR_ACTIONS.map((action) => [action, ACTION_LABEL[action]])
      : MODERATION_ACTIONS.map((action) => [action, moderationText(action)]);
  return `<optgroup label="${LOG_TEXT[log]}">
${[...named]
  .sort(([, a], [, b]) => a.localeCompare(b, 'en'))
  .map(([action, label]) => option(action, label, chosen))
  .join('\n')}
</optgroup>`;
};

const day = (name: 'from' | 'to', label: string, asked: AuditAsked): string =>
  `<div><label for="audit-${name}">${label}</label>
<input type="date" id="audit-${name}" name="${name}" value="${escapeHtml(asked[name] ?? '')}" autocomplete="off" aria-describedby="audit-dates-hint"></div>
`;

const hidden = (name: string, value: string): string =>
  `<input type="hidden" name="${name}" value="${escapeHtml(value)}">\n`;

const isNarrowed = ({ from, to, log, who, action, outcome, words }: AuditAsked): boolean =>
  [from, to, log, who, action, outcome, words].some((value) => value !== null);

function filters({ csrf, asked }: AuditView): string {
  return `<form method="post" action="/admin/audit/search" class="band audit-filters" autocomplete="off" aria-label="Find entries">
${hidden('csrf', csrf)}<div class="wide"><label for="audit-words">${AUDIT_SEARCH_LABEL}</label>
<input type="text" id="audit-words" name="words" value="${escapeHtml(asked.words ?? '')}" maxlength="${String(MAXIMUM_SEARCH_LENGTH)}" autocomplete="off" autocapitalize="off" spellcheck="false" aria-describedby="audit-words-hint"></div>
${day('from', 'From', asked)}${day('to', 'To', asked)}${choice('log', 'Log', 'Both logs', asked, options(LOG_TEXT, asked.log))}${choice('who', 'Who', 'Anybody', asked, options(ACTOR_TEXT, asked.who), 'audit-who-hint')}${choice('action', 'Action', 'Every action', asked, `${actionsOf('operator', asked.action)}\n${actionsOf('moderation', asked.action)}`)}${choice('outcome', 'Outcome', 'Every outcome', asked, options(OUTCOME_TEXT, asked.outcome))}<button type="submit" class="primary">Show entries</button>
<p class="hint" id="audit-words-hint">${AUDIT_SEARCH_HINT}</p>
<p class="hint"><span id="audit-who-hint">${AUDIT_ACTOR_HINT}</span> <span id="audit-dates-hint">${AUDIT_DATES_HINT}</span></p>
</form>${isNarrowed(asked) ? '\n<p class="pager"><a href="/admin/audit">Show every entry</a></p>' : ''}`;
}

/** The day, and the time to the second under it. */
function when(at: number): string {
  const iso = inSeconds(at);
  return `<time datetime="${iso}">${iso.slice(0, 10)} <small>${iso.slice(11, 19)} ${ADMIN_TIME_ZONE}</small></time>`;
}

/** What an entry is about: an account, a report, a room or the passkey of a sign-in, each that it names. */
function about({ about: whom, reportId, roomId, passkeyId }: AuditEntry): string {
  const lines = [
    ...(whom === null
      ? []
      : [
          whom.displayName === null
            ? account(whom)
            : `<a href="${riderPath(whom.id)}">${riderText(whom.displayName)}</a> <code>${escapeHtml(whom.id)}</code>`,
        ]),
    ...(reportId === null ? [] : [`Report ${String(reportId)}`]),
    ...(roomId === null ? [] : [`Room <code>${escapeHtml(roomId)}</code>`]),
    ...(passkeyId === null ? [] : [`Passkey <code>${escapeHtml(passkeyId)}</code>`]),
  ];
  return lines.length === 0 ? 'None' : lines.map((line) => `<p>${line}</p>`).join('');
}

function row(entry: AuditEntry, owner: string): { head: string; cells: string[] } {
  const { log, id, at, by, outcome, action, reason } = entry;
  const logged = `${LOG_TEXT[log]} <small>Entry ${String(id)}</small>`;
  const ofOperator = log === 'operator' ? logCells({ ...entry, at: inSeconds(at) }) : undefined;
  if (log === 'operator' && ofOperator === undefined) {
    return {
      head: 'Not shown',
      cells: [when(at), logged, '', '', '', escapeHtml(LOG_ENTRY_NOT_SHOWN_TEXT)],
    };
  }
  const [, label, source, , detail] = ofOperator ?? [
    '',
    `<strong>${riderText(moderationText(action))}</strong>`,
    '',
    '',
    reason === null ? '' : quoted(whose(action, reason.text, by?.id === owner), reason),
  ];
  const who = by === null ? ACTOR_TEXT.nobody : by.id === owner ? YOU : account(by);
  return {
    head: label,
    cells: [
      when(at),
      logged,
      source === '' ? who : `${who} <small>${source}</small>`,
      OUTCOME_TEXT[outcome] ?? '',
      about(entry),
      detail === '' ? 'None' : detail,
    ],
  };
}

/** The next, older page: a link, or for a search a form, because its words may not be in an address. */
function older({ csrf, asked }: AuditView, before: string): string {
  if (asked.words === null) {
    return `<a href="${escapeHtml(auditPath(asked, before))}">Older entries</a>`;
  }
  const fields = (['words', 'from', 'to', 'log', 'who', 'action', 'outcome'] as const)
    .map((name) => hidden(name, asked[name] ?? ''))
    .join('');
  return `<form method="post" action="/admin/audit/search" autocomplete="off" aria-label="Older entries">
${hidden('csrf', csrf)}${fields}${hidden('before', before)}<button type="submit" class="secondary">Older entries</button>
</form>`;
}

function list(view: AuditView): string {
  const { shown, asked } = view;
  if (shown.kind === 'unreadable') return `<p class="problem">${AUDIT_UNREADABLE_TEXT}</p>`;
  if (shown.kind === 'not-shown') return `<p class="problem">${AUDIT_NOT_SHOWN_TEXT}</p>`;
  const read = `<span class="hint">Read ${readableMoment(inSeconds(shown.readAt))}.</span>`;
  const narrowed = isNarrowed(asked);
  if (shown.total === 0) {
    return `<p class="count">${narrowed ? NO_ENTRY_MATCHES_TEXT : NO_ENTRIES_TEXT} ${read}</p>`;
  }
  const count = shown.total === 1 ? '1 entry' : `${shown.total.toLocaleString('en-GB')} entries`;
  const links = [
    ...(shown.older === null ? [] : [older(view, placeText(shown.older))]),
    // After a search the form above, sent again, is the way back.
    ...(asked.before === null || asked.words !== null
      ? []
      : [`<a href="${escapeHtml(auditPath(asked))}">Newest entries</a>`]),
  ];
  const way = links.join(asked.words === null ? ' · ' : '\n');
  return [
    `<p class="count">${count}${narrowed ? (shown.total === 1 ? ' matches' : ' match') : ''}. ${String(shown.entries.length)} on this page. ${read}</p>`,
    shown.entries.length === 0
      ? `<p>${NO_OLDER_ENTRIES_TEXT}</p>`
      : blockTable(
          'audit-caption',
          'Log entries, newest first',
          COLUMNS,
          shown.entries.map((entry) => row(entry, view.owner)),
          ' audit',
        ),
    ...(links.length === 0 ? [] : [asked.words === null ? `<p class="pager">${way}</p>` : way]),
  ].join('\n');
}

export const auditBody = (view: AuditView): string => `<p>${AUDIT_INTRO_TEXT}</p>
${card(filters(view))}${card(list(view))}`;
