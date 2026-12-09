// SPDX-License-Identifier: AGPL-3.0-or-later

import { useId, type JSX } from 'react';

import type { SignUpAsks, SignUpDetails } from '../instance/instance-port';
import { HEALTH_DATA_CONSENT } from '../privacy/health-data-consent';
import { CONSUMER_HEALTH_DATA_URL } from '../privacy/policy';

/**
 * **What a new rider gives an instance that takes usernames** — #3509, ADR
 * 0105 D-2.2, D-2.6, D-4.4, D-4.5 and D-7: on the Connect screen's step for a
 * card or an invite, under the display name, and only where the instance's
 * `GET /instance` said it takes usernames.
 *
 * - `required` — the hosted sign-up: a username, an email address, the 18+
 *   declaration and the explicit consent to health data, each its own field
 *   and its own sentence. The consent is a separate, unticked box, never
 *   folded into the terms (the Washington My Health My Data Act opt-in the
 *   owner ruled to comply with, #3515), in the words of
 *   `privacy/health-data-consent.ts`, with a link to the Consumer Health
 *   Data page.
 * - `on` — a username alone, which may be left blank.
 *
 * The sentence beside the address is ADR 0105 D-2.6: whoever reads that
 * mailbox can sign in to the account.
 *
 * ⚠️ **Every sentence here is DRAFT wording for the owner to approve**. The
 * consent's own words live in `privacy/health-data-consent.ts`, because the
 * instance stores which version of them the rider agreed to (#3515).
 */
export const SIGN_UP_TEXT = {
  heading: 'New to this server',
  lead: 'This server asks a new rider for these. If this device is already signed up here, leave them as they are.',
  /** Under Connect, after the first press asked the server what it needs. */
  askedFirst:
    'This server asks a new rider for a few more details, now shown above. Fill them in and press Connect again. If this device is already signed up here, just press Connect again.',
  usernameLabel: 'Username',
  usernameHint:
    'You sign in with it on a new device. 3 to 30 lower-case letters, digits, - and _. Other riders never see it: they see your name above.',
  usernameOptional: 'Optional on this server.',
  emailLabel: 'Email address',
  emailHint:
    'This server mails a code to it to confirm it, and to sign you in on a new device if you have no other.',
  /** ADR 0105 D-2.6: said where an address is added. */
  mailboxSignsIn:
    'Whoever can read the mail at this address can sign in to your account, so use an address only you read.',
  adultLabel: 'I am 18 or over',
  adultHint: 'This server is for riders aged 18 or over. It keeps only that you said so, and when.',
  consentLabel: HEALTH_DATA_CONSENT.label,
  consentHint: HEALTH_DATA_CONSENT.hint,
  consentPageLink: HEALTH_DATA_CONSENT.pageLink,
} as const;

/** The fields as the screen holds them while the rider types. */
export type SignUpDraft = SignUpDetails;

export const EMPTY_SIGN_UP: SignUpDraft = {
  username: '',
  recoveryEmail: '',
  confirmsAdult: false,
  consentsToHealthData: false,
};

/** What to send for `asks`: nothing it does not ask for. */
export function signUpToSend(asks: SignUpAsks, draft: SignUpDraft): Partial<SignUpDetails> {
  if (asks === 'off') return {};
  if (asks === 'on') return { username: draft.username };
  return draft;
}

export function SignUpFields({
  asks,
  draft,
  onChange,
}: {
  readonly asks: SignUpAsks;
  readonly draft: SignUpDraft;
  readonly onChange: (next: SignUpDraft) => void;
}): JSX.Element | null {
  const usernameId = useId();
  const usernameHintId = useId();
  const emailId = useId();
  const emailHintId = useId();
  const adultHintId = useId();
  const consentHintId = useId();
  if (asks === 'off') return null;
  const required = asks === 'required';
  return (
    <fieldset className="oyl-connect__sign-up">
      <legend>{SIGN_UP_TEXT.heading}</legend>
      <p className="oyl-muted">{SIGN_UP_TEXT.lead}</p>
      <p className="oyl-connect__field">
        <label htmlFor={usernameId}>{SIGN_UP_TEXT.usernameLabel}</label>
        <input
          className="oyl-input"
          id={usernameId}
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          maxLength={30}
          aria-describedby={usernameHintId}
          value={draft.username}
          onChange={(event) => onChange({ ...draft, username: event.target.value })}
        />
        <span className="oyl-muted" id={usernameHintId}>
          {SIGN_UP_TEXT.usernameHint}
          {required ? '' : ` ${SIGN_UP_TEXT.usernameOptional}`}
        </span>
      </p>
      {required ? (
        <>
          <p className="oyl-connect__field">
            <label htmlFor={emailId}>{SIGN_UP_TEXT.emailLabel}</label>
            <input
              className="oyl-input"
              id={emailId}
              type="email"
              autoComplete="email"
              aria-describedby={emailHintId}
              value={draft.recoveryEmail}
              onChange={(event) => onChange({ ...draft, recoveryEmail: event.target.value })}
            />
            <span className="oyl-muted" id={emailHintId}>
              {SIGN_UP_TEXT.emailHint} {SIGN_UP_TEXT.mailboxSignsIn}
            </span>
          </p>
          <p className="oyl-connect__field">
            <label className="oyl-connect__check">
              <input
                type="checkbox"
                aria-describedby={adultHintId}
                checked={draft.confirmsAdult}
                onChange={(event) => onChange({ ...draft, confirmsAdult: event.target.checked })}
              />{' '}
              {SIGN_UP_TEXT.adultLabel}
            </label>
            <br />
            <span className="oyl-muted" id={adultHintId}>
              {SIGN_UP_TEXT.adultHint}
            </span>
          </p>
          <p className="oyl-connect__field">
            <label className="oyl-connect__check">
              <input
                type="checkbox"
                aria-describedby={consentHintId}
                checked={draft.consentsToHealthData}
                onChange={(event) =>
                  onChange({ ...draft, consentsToHealthData: event.target.checked })
                }
              />{' '}
              {SIGN_UP_TEXT.consentLabel}
            </label>
            <br />
            <span className="oyl-muted" id={consentHintId}>
              {SIGN_UP_TEXT.consentHint}
            </span>
          </p>
          <p className="oyl-connect__field">
            <a
              className="oyl-button oyl-button--secondary"
              href={CONSUMER_HEALTH_DATA_URL}
              target="_blank"
              rel="noreferrer"
            >
              {SIGN_UP_TEXT.consentPageLink}
            </a>
          </p>
        </>
      ) : null}
    </fieldset>
  );
}
