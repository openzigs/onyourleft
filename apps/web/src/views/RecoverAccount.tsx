// SPDX-License-Identifier: AGPL-3.0-or-later

import { useId, useState, type JSX } from 'react';

import { Button } from '../design/Button';
import { StatusMessage } from '../design/StatusMessage';
import type { InstancePort, RecoverOutcome } from '../instance/instance-port';

/**
 * **Recover my account** — #3742, on the Connect screen.
 *
 * A rider who has lost every device types one of the recovery codes they were
 * shown when they joined, with the server's card, and THIS device's key is
 * added to their account (`InstancePort.recover`, `POST /v1/auth/recover`,
 * sealed-only and signed by this device's own key). The card is what the
 * request is sealed to, so it is asked for here too: pasted, because the
 * Connect screen has ONE scan (#2828's ruling), and that one is the flow's.
 *
 * The disclosure draws its form only while it is open, so a rider who never
 * opens it meets one control — its summary — and the Connect flow's checks
 * of its own controls are not handed this one's.
 *
 * The full reset is offered beside the code: a rider who thinks someone else
 * may have their codes replaces them all in the same step, and the new ones
 * are shown once by the Instance screen's codes panel.
 *
 * **Or by email** (#3908, ADR 0105 D-2.3): a rider with no code at hand
 * chooses the mail, types their username or a recovery address, and asks the
 * instance to mail a code (`InstancePort.requestSignInMail`). What the screen
 * says next is the same whether or not the name or address exists, as the
 * instance's answer is: it says where a code goes IF there is an account,
 * never that there is one. The mailed code is then typed into the same form,
 * and goes to the same recovery as `emailToken`. A link in the mail is not
 * followed: opening it on the phone fills the code in once the App Link issue
 * lands, and until then the code is typed.
 *
 * ⚠️ **Every sentence here is DRAFT wording for the owner to approve.**
 */
export const RECOVER_TEXT = {
  summary: 'Recover my account',
  lead:
    'If you have lost every device that signs in to your account, this device can take its ' +
    'place. You need your server’s card — the code its setup page or whoever runs it gives ' +
    'you — and one of the recovery codes you were shown when you joined, or a code the server ' +
    'mails to your recovery address, if it sends mail.',
  cardLabel: 'Your server’s card',
  codeLabel: 'One of your recovery codes',
  reset: 'Also replace all my recovery codes with new ones',
  resetHint:
    'Do this if someone else may have seen your codes. Your old codes stop working, every ' +
    'recovery address is cleared, and the new codes are shown once, here.',
  nothingSent: 'Nothing is sent until you press “Recover my account”.',
  button: 'Recover my account',
  /** #3908: how the rider will recover, chosen before the code is typed. */
  howLegend: 'How will you recover?',
  withCode: 'With one of my recovery codes',
  byMail: 'With a code mailed to my recovery address',
  whoLabel: 'Your username, or your recovery address',
  ask: 'Email me a code',
  /** The same whether or not the name or address exists: the instance never says. */
  asked:
    'If that is the username or a recovery address of an account on this server, and the ' +
    'address has been its recovery address for more than a week, a code is on its way to it. ' +
    'It works once, for 30 minutes. Type it below, on this device.',
  mailedCodeLabel: 'The code from the mail',
  nothingSentByMail: 'Nothing is sent until you press “Email me a code” or “Recover my account”.',
} as const;

export function RecoverAccount({
  port,
  onRecovered,
}: {
  readonly port: InstancePort;
  /**
   * What the recovery came to: signed in, or refused with new codes — the
   * instance replaced them, and only the sign-in after it failed — which the
   * screen must still show once.
   */
  readonly onRecovered: (outcome: RecoverOutcome) => void;
}): JSX.Element {
  const cardId = useId();
  const codeId = useId();
  const whoId = useId();
  const resetHintId = useId();
  const [open, setOpen] = useState(false);
  const [card, setCard] = useState('');
  const [code, setCode] = useState('');
  const [mailed, setMailed] = useState(false);
  const [who, setWho] = useState('');
  const [asked, setAsked] = useState<'asked' | { readonly refused: string } | undefined>(undefined);
  const [reset, setReset] = useState(false);
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<string | undefined>(undefined);

  async function recover(): Promise<void> {
    setBusy(true);
    setRefusal(undefined);
    const outcome = mailed
      ? await port.recover(card, code, reset, true)
      : await port.recover(card, code, reset);
    setBusy(false);
    if (outcome.kind === 'refused') setRefusal(outcome.text);
    if (outcome.kind === 'connected' || outcome.recoveryCodes !== undefined) onRecovered(outcome);
  }

  async function askForMail(): Promise<void> {
    setBusy(true);
    setAsked(undefined);
    setRefusal(undefined);
    const outcome = await port.requestSignInMail(card, who);
    setBusy(false);
    setAsked(outcome.kind === 'asked' ? 'asked' : { refused: outcome.text });
  }

  return (
    <details
      className="oyl-details oyl-recover"
      open={open}
      onToggle={(event) => {
        setOpen(event.currentTarget.open);
      }}
    >
      <summary>{RECOVER_TEXT.summary}</summary>
      {open ? (
        <>
          <p>{RECOVER_TEXT.lead}</p>
          <form
            className="oyl-connect__form"
            aria-label={RECOVER_TEXT.summary}
            onSubmit={(event) => {
              event.preventDefault();
              void recover();
            }}
          >
            <p className="oyl-connect__field">
              <label htmlFor={cardId}>{RECOVER_TEXT.cardLabel}</label>
              <textarea
                className="oyl-input oyl-instance__card-box"
                id={cardId}
                rows={3}
                spellCheck={false}
                autoCapitalize="off"
                autoComplete="off"
                value={card}
                onChange={(event) => {
                  setCard(event.target.value);
                  setRefusal(undefined);
                }}
              />
            </p>
            <fieldset>
              <legend>{RECOVER_TEXT.howLegend}</legend>
              {(
                [
                  [false, RECOVER_TEXT.withCode],
                  [true, RECOVER_TEXT.byMail],
                ] as const
              ).map(([byMail, label]) => (
                <p key={label}>
                  <label>
                    <input
                      type="radio"
                      name={`${codeId}-how`}
                      checked={mailed === byMail}
                      onChange={() => {
                        setMailed(byMail);
                        setRefusal(undefined);
                      }}
                    />{' '}
                    {label}
                  </label>
                </p>
              ))}
            </fieldset>
            {mailed ? (
              <>
                <p className="oyl-connect__field">
                  <label htmlFor={whoId}>{RECOVER_TEXT.whoLabel}</label>
                  <input
                    className="oyl-input"
                    id={whoId}
                    autoComplete="username"
                    autoCapitalize="off"
                    autoCorrect="off"
                    spellCheck={false}
                    value={who}
                    onChange={(event) => {
                      setWho(event.target.value);
                      setAsked(undefined);
                    }}
                  />
                </p>
                <p>
                  <Button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      void askForMail();
                    }}
                  >
                    {RECOVER_TEXT.ask}
                  </Button>
                </p>
                {asked === undefined ? null : asked === 'asked' ? (
                  <StatusMessage tone="info" label="Asked" live>
                    {RECOVER_TEXT.asked}
                  </StatusMessage>
                ) : (
                  <StatusMessage tone="danger" label="Not asked" live>
                    {asked.refused}
                  </StatusMessage>
                )}
              </>
            ) : null}
            <p className="oyl-connect__field">
              <label htmlFor={codeId}>
                {mailed ? RECOVER_TEXT.mailedCodeLabel : RECOVER_TEXT.codeLabel}
              </label>
              <input
                className="oyl-input"
                id={codeId}
                autoComplete="off"
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
                value={code}
                onChange={(event) => {
                  setCode(event.target.value);
                  setRefusal(undefined);
                }}
              />
            </p>
            <p>
              <label>
                <input
                  type="checkbox"
                  aria-describedby={resetHintId}
                  checked={reset}
                  onChange={(event) => {
                    setReset(event.target.checked);
                  }}
                />{' '}
                {RECOVER_TEXT.reset}
              </label>
            </p>
            <p className="oyl-muted" id={resetHintId}>
              {RECOVER_TEXT.resetHint}
            </p>
            <p className="oyl-muted">
              {mailed ? RECOVER_TEXT.nothingSentByMail : RECOVER_TEXT.nothingSent}
            </p>
            <Button type="submit" disabled={busy}>
              {RECOVER_TEXT.button}
            </Button>
            {refusal === undefined ? null : (
              <StatusMessage tone="danger" label="Not recovered" live>
                {refusal}
              </StatusMessage>
            )}
          </form>
        </>
      ) : null}
    </details>
  );
}
