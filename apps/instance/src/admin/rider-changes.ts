// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **What the owner can change about one rider, as the pages draw it** (#5119,
 * ADR 0130 D-6, ADR 0132): the forms on the rider's own page that end their
 * sessions and revoke a device, and the page of its own that suspends the
 * account or lifts that.
 *
 * ⚠️ **What is typed on that page is kept nowhere until it is sent.** It is in
 * the form alone. It closes by itself as a rider's page does, so it says so at
 * its start, and the note before it closes says to send or copy the text.
 *
 * The rules of a statement of reasons are the moderation code's
 * (`moderation/statements.ts`). What is this page's is that its texts are
 * shorter, for a form is at most 4 KiB, and that a problem is found before the
 * passkey is asked for, while the text is still in the form.
 */

import { escapeHtml } from '../html.ts';
import { checkReason } from '../moderation/moderation.ts';
import { readStatementFields } from '../moderation/statements.ts';
import {
  CHANGE_REASONS,
  type ChangeReason,
  type RiderChangeOutcome,
  type RiderToDecide,
} from '../store/rider-changes.ts';
import { card, stepUpForm } from './pages.ts';
import {
  closesText,
  closingNote,
  RIDER_LOGGED_TEXT,
  riderPath,
  type Closing,
} from './rider-closing.ts';
import type { RiderState } from '../store/rider-admin.ts';
import { RIDER_STATE_TEXT, riderText } from './rider-pages.ts';

/** The longest texts of this page, in characters: together with the passkey's answer they fit a form. */
export const SUSPENSION_LIMITS = { reason: 300, facts: 800, ground: 300 } as const;

export const SUSPEND_HEADING = 'Suspend an account';
export const LIFT_HEADING = 'Lift a suspension';
export const NOT_KEPT_TEXT =
  'What you type here is not kept until you send it. It is gone when the page closes.';
export const SUSPEND_TEXT =
  'The rider is signed out everywhere and cannot sign in. Nothing they own is deleted. They are shown the statement you write here, and can appeal.';
export const LONGER_TEXT = 'For a longer statement, suspend from the app’s Moderation screen.';
export const LIFT_TEXT =
  'The rider can sign in again, unless the account waits for approval or was refused.';
export const OWN_ACCOUNT_TEXT =
  'This is your own account. End its sessions or revoke a device in the app.';
export const MODERATOR_TEXT =
  'This account is a moderator’s. It cannot be suspended, and a suspension of it cannot be lifted, from here.';
/** Why the last device stays; `canSuspend`: whether the page offers that in its place. */
export const lastDeviceText = (canSuspend: boolean): string =>
  `This is the account’s last working device, so it cannot be revoked here: the rider could be left with no way in.${canSuspend ? ' To stop the account, use Suspend.' : ''}`;
const END_SESSIONS_TEXT =
  'This signs every device out once. A device that is still set up signs in again by itself. To stop one device, revoke it below.';
const REVOKE_TEXT =
  'A device you revoke can never sign in to this account again. A current version of the rider’s app tells them that you did this. An older one does not.';
/** Said in the form, before anything is sent, when the session's own answer has run out. */
export const START_AGAIN_FIRST_TEXT =
  'Nothing was changed: these pages need your passkey again before they show a rider. Copy what you have typed, go back to that rider’s page and start again.';

const REASON_TEXT: Readonly<Record<ChangeReason, string>> = {
  rider_asked: 'The rider asked',
  device_lost: 'The device was lost',
  account_misused: 'The account was misused',
  other: 'Another reason',
};

export const isChangeReason = (value: unknown): value is ChangeReason =>
  (CHANGE_REASONS as readonly unknown[]).includes(value);

const hidden = (name: string, value: string): string =>
  `<input type="hidden" name="${name}" value="${escapeHtml(value)}">\n`;

const why = (id: string): string => `<label for="${id}">Why</label>
<select id="${id}" name="why" required>
<option value="">Choose a reason</option>
${CHANGE_REASONS.map((each) => `<option value="${each}">${REASON_TEXT[each]}</option>`).join('\n')}
</select>
`;

/** Above the table of devices: every session ended at once. */
export const endSessionsForm = (id: string, csrf: string): string => `<h3>Sign every device out</h3>
<p>${END_SESSIONS_TEXT}</p>
${stepUpForm(
  `${riderPath(id)}/end-sessions`,
  'rider_end_sessions',
  csrf,
  'Sign every device out',
  `${hidden('athleteId', id)}${why('why-sessions')}`,
  'End sessions',
  'danger',
)}
<h3>Each device</h3>
<p>${REVOKE_TEXT}</p>`;

/** Beside a device that works. */
export const revokeForm = (id: string, csrf: string, publicKey: string, row: number): string =>
  stepUpForm(
    `${riderPath(id)}/revoke-device`,
    'rider_revoke_device',
    csrf,
    `Revoke the device ${publicKey.slice(0, 8)}`,
    `${hidden('athleteId', id)}${hidden('deviceKey', publicKey)}${why(`why-${String(row)}`)}`,
    'Revoke',
    'danger',
  );

const sessions = (ended: number): string =>
  ended === 0
    ? 'No session was open.'
    : ended === 1
      ? '1 session ended.'
      : `${String(ended)} sessions ended.`;

/** The rider the page after a change shows, or `null` where it cannot be drawn. */
export interface RiderAfter {
  readonly state: RiderState;
  readonly who: 'own' | 'moderator' | 'rider';
}

/** Whether the pages offer to suspend this account. */
export const canSuspend = (rider: RiderAfter | null): boolean =>
  rider !== null && rider.who === 'rider' && rider.state !== 'suspended';

/** What came of ending sessions or revoking a device; not for `'ask'` or `'unknown'`, which are pages of their own. */
export function changeText(
  change: 'sessions' | 'device',
  outcome: Exclude<RiderChangeOutcome, 'ask' | 'unknown'>,
  after: RiderAfter | null,
): string {
  switch (outcome) {
    case 'own':
      return `Nothing was changed. ${OWN_ACCOUNT_TEXT}`;
    case 'last_device':
      return `Nothing was changed. ${lastDeviceText(canSuspend(after))}`;
    case 'no_device':
      return 'Nothing was changed. That device is revoked already, or is not this account’s.';
    default:
      return `${change === 'sessions' ? 'Every device is signed out.' : 'The device is revoked.'} ${sessions(outcome.ended)}`;
  }
}

/** What a lifted suspension leaves, by the state the account is in then. */
const LIFTED_TEXT: Readonly<Record<RiderState, string>> = {
  active: ' The rider can sign in again.',
  waiting: ' The account still waits for approval.',
  refused: ' The account was refused, so the rider still cannot sign in.',
  suspended: ' The account has been suspended again since.',
};

/** What came of a suspension, or of its lifting. */
export const decisionText = (
  change: 'suspend' | 'unsuspend',
  came: 'done' | 'refused' | 'unsure',
  reportId: number | null,
  after: RiderAfter | null,
): string =>
  came === 'refused'
    ? 'Nothing was changed. The account or the report has changed since you opened that page, or the account is a moderator’s.'
    : came === 'unsure'
      ? 'The server did not say whether the change was made. The state of the account says it.'
      : change === 'unsuspend'
        ? `The suspension is lifted.${after === null ? '' : LIFTED_TEXT[after.state]}`
        : `The account is suspended. The rider is signed out everywhere, and is shown your statement.${reportId === null ? '' : ` Report ${String(reportId)} is closed.`}`;

type Fields = Readonly<Record<string, string>>;

const FIELD_TEXT: Readonly<Record<string, string>> = {
  reason: 'The reason',
  'statement.facts': 'The facts',
  'statement.legalGround': 'The law',
  'statement.termsGround': 'The terms',
  'statement.decidedOn': 'What it was decided on',
};

const longer = (text: string, limit: number): boolean => [...text.trim()].length > limit;

/** The statement of reasons as the moderation route takes it, from the form's fields. */
export const statementOf = (fields: Fields): Readonly<Record<string, unknown>> => ({
  facts: fields.facts,
  decidedOn: fields.decidedOn,
  legalGround: fields.legalGround,
  termsGround: fields.termsGround,
  moderatorConflict: fields.conflict === 'yes',
});

/** The report a form names: its number, `null` for none, and `undefined` for what is neither. */
export function reportNamed(text: string | null | undefined): number | null | undefined {
  if (text === '' || text === null) return null;
  return text !== undefined && /^[1-9][0-9]{0,14}$/.test(text) ? Number(text) : undefined;
}

/**
 * What is wrong with a form of this page, in one sentence that never says what
 * was typed; `null` when the moderation route will take it.
 */
export function suspensionProblem(
  change: 'rider_suspend' | 'rider_unsuspend',
  fields: Fields,
  /** Unix milliseconds. */
  now: number,
): string | null {
  const reason = checkReason(fields.reason);
  const statement =
    change === 'rider_suspend' ? readStatementFields(statementOf(fields), now) : undefined;
  const found = [
    ...(reason.ok ? [] : [{ field: 'reason', problem: reason.problem }]),
    ...(statement === undefined || statement.ok ? [] : statement.fields),
    ...(
      [
        ['reason', fields.reason, SUSPENSION_LIMITS.reason],
        ['statement.facts', fields.facts, SUSPENSION_LIMITS.facts],
        ['statement.legalGround', fields.legalGround, SUSPENSION_LIMITS.ground],
        ['statement.termsGround', fields.termsGround, SUSPENSION_LIMITS.ground],
      ] as const
    ).flatMap(([field, text, limit]) =>
      longer(text ?? '', limit)
        ? [{ field, problem: `must be at most ${String(limit)} characters` }]
        : [],
    ),
  ][0];
  if (found !== undefined) {
    // The rule that asks for one of the two grounds is a sentence of its own.
    if (found.problem.startsWith('give ')) {
      return 'Nothing was changed. Give the law, the terms or both.';
    }
    const problem = found.problem.replace(/ \([^)]*\)$/, '');
    return `Nothing was changed. ${FIELD_TEXT[found.field] ?? 'The form'} ${problem}.`;
  }
  if (change === 'rider_unsuspend') return null;
  const whole =
    reportNamed(fields.reportId) !== undefined && ['yes', 'no'].includes(fields.conflict ?? '');
  return whole ? null : 'Nothing was changed. That form is not whole.';
}

/** On the rider's own page: the way to the page of its own, or why there is none. */
export function suspensionPart(
  id: string,
  suspended: boolean,
  who: 'own' | 'moderator' | 'rider',
): string {
  if (who === 'own') return '<p>This is your own account, so it cannot be suspended.</p>';
  if (who === 'moderator') return `<p>${MODERATOR_TEXT}</p>`;
  return `<p>${suspended ? LIFT_TEXT : SUSPEND_TEXT}</p>
<p><a class="action" href="${riderPath(id)}/suspend">${suspended ? 'Lift the suspension' : 'Suspend this account'}</a></p>`;
}

export interface DecideView {
  readonly csrf: string;
  readonly rider: RiderToDecide;
  readonly who: 'own' | 'moderator' | 'rider';
  readonly closing: Closing;
}

const textField = (
  name: string,
  label: string,
  limit: number,
  rows: number,
  required = false,
): string => `<label for="${name}">${label}</label>
<textarea id="${name}" name="${name}" rows="${String(rows)}" maxlength="${String(limit)}"${required ? ' required' : ''} autocomplete="off" aria-describedby="${name}-hint"></textarea>
<p class="hint" id="${name}-hint">At most ${String(limit)} characters.</p>
`;

const choices = (
  legend: string,
  name: string,
  chosen: string,
  options: readonly (readonly [string, string])[],
): string => `<fieldset>
<legend>${legend}</legend>
<ul class="models">
${options
  .map(
    ([value, label]) =>
      `<li><input type="radio" id="${name}-${value}" name="${name}" value="${value}"${value === chosen ? ' checked' : ''}><label for="${name}-${value}">${label}</label></li>`,
  )
  .join('\n')}
</ul>
</fieldset>
`;

/** The app's words (`ModerationView.tsx`), as the statement's are. */
const REASON_LABEL = 'Reason for the log';
const CONFLICT_LABEL = 'This involves me: declare a conflict of interest';

/** The statement's fields in the app's words (`ModerationView.tsx` §`STATEMENT_TEXT`). */
const suspendForm = ({ csrf, rider }: DecideView): string => `<p>${SUSPEND_TEXT}</p>
<p>${LONGER_TEXT}</p>
${stepUpForm(
  `${riderPath(rider.id)}/suspend`,
  'rider_suspend',
  csrf,
  'Suspend this account',
  `${hidden('athleteId', rider.id)}${hidden('reportId', rider.reportId === null ? '' : String(rider.reportId))}${textField('reason', REASON_LABEL, SUSPENSION_LIMITS.reason, 2, true)}<h3>Statement of reasons</h3>
<p>The rider is shown this, and not the reason above. Give the law, the terms or both. Never write a place or a coordinate.</p>
${textField('facts', 'What they did: the facts you relied on', SUSPENSION_LIMITS.facts, 6, true)}${choices(
    'Decided on',
    'decidedOn',
    rider.reportId === null ? 'own_initiative' : 'report',
    [
      ['report', 'A report from a rider'],
      ['notice', 'A notice'],
      ['own_initiative', 'Your own finding'],
    ],
  )}${textField('legalGround', 'The law it breaks, and why (if it is illegal)', SUSPENSION_LIMITS.ground, 3)}${textField('termsGround', 'The terms it breaks, and why (if it breaks them)', SUSPENSION_LIMITS.ground, 3)}<ul class="models">
<li><input type="checkbox" id="conflict" name="conflict" value="yes"><label for="conflict">${CONFLICT_LABEL}</label></li>
</ul>
`,
  'Suspend this account',
  'danger',
)}`;

const liftForm = ({ csrf, rider }: DecideView): string => `<p>${LIFT_TEXT}</p>
${stepUpForm(
  `${riderPath(rider.id)}/unsuspend`,
  'rider_unsuspend',
  csrf,
  'Lift the suspension',
  `${hidden('athleteId', rider.id)}${textField('reason', REASON_LABEL, SUSPENSION_LIMITS.reason, 2, true)}`,
  'Lift the suspension',
)}`;

/** The page of its own: suspends the account, or lifts that, by what it is now. */
export function decideBody(view: DecideView): string {
  const { rider, who } = view;
  const suspended = rider.state === 'suspended';
  const fixed = who !== 'rider';
  const facts = [
    ['Account id', `<code>${escapeHtml(rider.id)}</code>`],
    ['State', RIDER_STATE_TEXT[rider.state]],
    // Said where the form sends it, and a lift sends none.
    ...(rider.reportId === null || fixed || suspended
      ? []
      : [['Answers report', String(rider.reportId)]]),
  ];
  return `${closingNote(view.closing, !fixed)}<p>${RIDER_LOGGED_TEXT} ${closesText(view.closing)}${fixed ? '' : ` ${NOT_KEPT_TEXT}`}</p>
<p class="reach"><a href="${riderPath(rider.id)}">Go back to that rider’s page</a></p>
${card(`<h2>${riderText(rider.displayName)}</h2>
<dl class="facts">${facts.map(([label, value]) => `<div><dt>${String(label)}</dt><dd>${String(value)}</dd></div>`).join('')}</dl>`)}${card(
    fixed
      ? suspensionPart(rider.id, suspended, who)
      : suspended
        ? liftForm(view)
        : suspendForm(view),
  )}`;
}
